// Início do negócio: jornada até a IA atender e, depois, o resumo do dia. Junta Agenda, catálogo,
// Pedidos, Orçamentos, canais e atendimento, por isso mora na camada de composição.

import { catalogPendingCodes } from '../../catalog';
import {
  BUSINESS_PRESETS,
  catalogItemPage,
  OFFER_PAGE_TABS,
  type HomeStepId,
  type PresetId,
  presetVerticals,
} from '../../shared/business-presets';
import { AppError } from '../../shared/errors';
import { resolveNichePack, unadoptedSuggestedOffers } from '../../shared/niche-packs';
import type { Env, Tenant } from '../../shared/types';
import { ordersOperations, quotesOperations } from '../runtime/verticals-registry';
import { loadHomeCharts } from './home-charts';
import { homeClock } from './home-clock';
import { loadHomeNeeds } from './home-needs';
import { loadHomeOpportunity } from './home-opportunity';
import { loadWorkspaceAccess } from './onboarding';
import type { HomeStep, WorkspaceHome } from './workspace-home-contract';
import { workspaceHomeFacts } from './workspace-home-repo';
import { hasPreparedAgenda } from './workspace-readiness';

type Access = Awaited<ReturnType<typeof loadWorkspaceAccess>>;

/** Primeira página de oferta principal que ainda precisa de item pronto. */
function primaryOfferStatus(
  tenant: Tenant,
  presetId: PresetId,
): {
  done: boolean;
  tab: string;
  itemId?: string;
  incompleteCount?: number;
} {
  // Prioriza a página principal: produto secundário vazio não bloqueia a Agenda.
  const primaryPage = BUSINESS_PRESETS[presetId].offerPages[0]!;
  const primaryTab = OFFER_PAGE_TABS[primaryPage.page];
  const active = tenant.catalog.filter(
    (item) => item.checked !== false && catalogItemPage(presetId, item) === primaryPage.page,
  );
  const eligible = active.filter((item) => catalogPendingCodes(item).length === 0);
  if (eligible.length > 0) return { done: true, tab: primaryTab };
  const incomplete = active.filter((item) => catalogPendingCodes(item).length > 0);
  if (incomplete.length > 0) {
    return {
      done: false,
      tab: primaryTab,
      itemId: incomplete[0]!.id,
      incompleteCount: incomplete.length,
    };
  }
  return { done: false, tab: primaryTab };
}

async function journeyStep(
  db: D1Database,
  id: HomeStepId,
  tenant: Tenant,
  presetId: PresetId,
  access: Access,
  tested: boolean,
): Promise<HomeStep> {
  const channels = Object.values(access.channels);
  switch (id) {
    case 'hours':
      return { id, done: hasPreparedAgenda(tenant), tab: 'agenda' };
    case 'offers': {
      const status = primaryOfferStatus(tenant, presetId);
      return {
        id,
        done: status.done,
        tab: status.tab,
        ...(status.itemId ? { itemId: status.itemId } : {}),
        ...(status.incompleteCount ? { incompleteCount: status.incompleteCount } : {}),
      };
    }
    case 'delivery_pix': {
      const { attendance, zones } = await ordersOperations.getAttendanceState(
        db,
        tenant.id,
        tenant.niche_template,
      );
      const delivery = !attendance.accepts_delivery || zones.some((zone) => zone.active);
      const payment = Boolean(attendance.pix_key.trim()) || attendance.accepts_pay_on_delivery;
      return delivery && !payment
        ? { id, done: false, ...PIX_FIELD }
        : { id, done: delivery && payment, tab: 'atendimento' };
    }
    case 'deposit_pix': {
      const { attendance } = await quotesOperations.getAttendanceState(db, tenant.id);
      return {
        id,
        done: Boolean(attendance.pix_key.trim()),
        ...PIX_FIELD,
        optional: true,
      };
    }
    case 'qualification':
      return { id, done: channels.some((channel) => channel.rule), tab: 'atendimento' };
    case 'test':
      return { id, done: tested, tab: 'atendimento', section: 'simulation' };
    case 'connect': {
      const connected = channels.some((channel) => channel.connected);
      return {
        id,
        done: access.can_operate,
        tab: connected ? 'atendimento' : 'conexoes',
      };
    }
  }
}

/** Onde a chave Pix é preenchida: Configurações → Recebimentos. */
const PIX_FIELD = { tab: 'workspace-settings', field: 'receiptsPixKey' } as const;

export async function loadWorkspaceHome(
  env: Env,
  tenant: Tenant,
  userId: number,
  canManage: boolean,
  now = Date.now(),
): Promise<WorkspaceHome> {
  const presetId = tenant.preset_id;
  if (!presetId) throw new AppError(404, undefined, 'Negócio não encontrado.');
  const db = env.DB;
  const recipe = BUSINESS_PRESETS[presetId];
  const pack = resolveNichePack(presetId, tenant.niche_template ?? null);
  const clock = homeClock(now);
  const [access, facts] = await Promise.all([
    loadWorkspaceAccess(db, tenant),
    workspaceHomeFacts(db, tenant.id),
  ]);
  const moment = access.can_operate ? 'live' : facts.attended ? 'paused' : 'setup';
  const owner = tenant.owner_user_id === userId;
  const base = {
    preset_id: presetId,
    niche_template: tenant.niche_template ?? null,
    moment,
    today: clock.today,
  } as const;
  if (moment === 'setup' && canManage)
    return {
      ...base,
      journey: await Promise.all(
        recipe.homeJourney.map((id) =>
          journeyStep(db, id, tenant, presetId, access, Number(facts.tested) === 1),
        ),
      ),
      suggested_offers: unadoptedSuggestedOffers(pack, tenant.catalog),
      can_rebuild: owner && Number(facts.still_empty) === 1,
      needs: [],
      opportunity: null,
      day: null,
      charts: [],
    };
  const usesAgenda = presetVerticals(presetId).includes('agenda');
  const [charts, needs, opportunity] = await Promise.all([
    loadHomeCharts(db, tenant.id, pack.home, clock, usesAgenda),
    // Quem só acompanha vê o dia e os gráficos; o que pede ação é de quem cuida.
    canManage
      ? loadHomeNeeds(
          env,
          {
            id: tenant.id,
            presetId,
            funnel: access.modules.crm,
            canGrow: owner && recipe.growsTo.includes('agenda_services_products'),
          },
          facts,
          {
            paused: moment === 'paused',
            connected: Object.values(access.channels).some((channel) => channel.connected),
          },
        )
      : [],
    canManage ? loadHomeOpportunity(db, tenant.id, pack.home.opportunity, clock) : null,
  ]);
  return {
    ...base,
    journey: [],
    suggested_offers: [],
    can_rebuild: false,
    needs,
    opportunity,
    ...charts,
  };
}
