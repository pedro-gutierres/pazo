// Início do negócio: jornada até a IA atender e, depois, o resumo do dia. Junta Agenda, catálogo,
// Pedidos, Orçamentos, canais e atendimento, por isso mora na camada de composição.

import {
  BUSINESS_PRESETS,
  catalogItemPage,
  OFFER_PAGE_TABS,
  type HomeNumberId,
  type HomeStepId,
  type PresetId,
} from '../../shared/business-presets';
import { AppError } from '../../shared/errors';
import { resolveNichePack, unadoptedSuggestedOffers } from '../../shared/niche-packs';
import {
  blockingIssues,
  readinessTarget,
  recommendationIssues,
  sortReadinessIssues,
  type ReadinessIssue,
} from '../../shared/readiness-contract';
import { catalogPendingCodes } from '../../catalog';
import type { Env, Tenant } from '../../shared/types';
import { getClientVertical } from '../../shared/vertical-contract';
import { configuredOAuthAdapter, findIntegrationConnection } from '../../integrations';
import { listOpenOwnerQuestions } from '../../attendance';
import { countManuallyConfirmedCharges } from '../../payments';
import { loadWorkspaceAccess } from './onboarding';
import { periodRange } from './overview';
import { workspaceMetrics } from './overview-repo';
import { ordersOperations, quotesOperations } from '../runtime/verticals-registry';
import type {
  HomePending,
  HomeQuickAction,
  HomeStep,
  WorkspaceHome,
} from './workspace-home-contract';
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

function pendingTab(presetId: PresetId): string {
  const vertical = BUSINESS_PRESETS[presetId].vertical;
  return vertical === 'orders' ? 'pedidos' : vertical === 'quotes' ? 'orcamentos' : 'conversas';
}

/**
 * Depois do 3º Pix conferido à mão, o Início sugere o Mercado Pago (só se o serviço está
 * disponível e o negócio ainda não ligou). `count` leva quantos o dono já conferiu.
 */
async function onlinePaymentsSuggestion(env: Env, tenantId: string, presetId: PresetId) {
  const vertical = BUSINESS_PRESETS[presetId].vertical;
  if (!getClientVertical(vertical).suggestedIntegrations.includes('mercadopago')) return 0;
  if (!configuredOAuthAdapter(env, 'mercadopago')) return 0;
  const [manual, connection] = await Promise.all([
    countManuallyConfirmedCharges(env.DB, tenantId),
    findIntegrationConnection(env.DB, tenantId, 'mercadopago', null),
  ]);
  if (connection?.status === 'connected') return 0;
  return manual >= 3 ? manual : 0;
}

/** Ajustes rápidos do Início: bloquear e fechar o dia só com Agenda; nada para quem não gerencia. */
export function homeQuickActions(presetId: PresetId, canManage: boolean): HomeQuickAction[] {
  if (!canManage) return [];
  return BUSINESS_PRESETS[presetId].vertical === 'agenda'
    ? ['block_time', 'close_day', 'pause_ai']
    : ['pause_ai'];
}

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
  const usesQuotes = recipe.vertical === 'quotes';
  const [access, facts, metrics, quotes, manualPix, questions] = await Promise.all([
    loadWorkspaceAccess(db, tenant),
    workspaceHomeFacts(db, tenant.id),
    workspaceMetrics(db, tenant.id, periodRange('today', now)!),
    usesQuotes ? quotesOperations.summary(db, tenant.id) : null,
    onlinePaymentsSuggestion(env, tenant.id, presetId),
    // Só quem cuida do negócio responde ao que a IA pergunta ao dono.
    canManage ? listOpenOwnerQuestions(db, tenant.id) : [],
  ]);
  const journey = canManage
    ? await Promise.all(
        recipe.homeJourney.map((id) =>
          journeyStep(db, id, tenant, presetId, access, Number(facts.tested) === 1),
        ),
      )
    : [];

  const pending: HomePending[] = [];
  const add = (id: HomePending['id'], count: number | null | undefined, tab: string) => {
    if (Number(count) > 0) pending.push({ id, count: Number(count), tab });
  };
  add('grave_cases', facts.grave_cases, 'conversas');
  if (canManage) add('owner_questions', facts.owner_questions, 'inicio');
  add('pix_to_check', facts.pix_to_check, pendingTab(presetId));
  add('waiting_conversations', facts.waiting_conversations, 'conversas');
  add('channel_down', facts.whatsapp_down, 'conexoes/whatsapp');
  add('channel_down', facts.instagram_down, 'conexoes/instagram');
  add('stalled_quotes', quotes?.stalled, 'orcamentos');
  add('online_payments', manualPix, 'workspace-settings');

  const values: Record<HomeNumberId, number> = {
    appointments_today: metrics.appointments,
    confirmed_today: metrics.confirmed,
    new_contacts: metrics.leads,
    sales_today: metrics.sales,
    sales_revenue: metrics.revenue_cents,
    converted: metrics.converted_leads,
    orders_today: metrics.orders,
    orders_open: metrics.orders_preparing,
    orders_revenue: metrics.orders_revenue_cents,
    orders_prep_minutes: metrics.orders_avg_prep_minutes,
    quotes_waiting: Number(quotes?.waiting ?? 0),
    quotes_sent: Number(quotes?.sent ?? 0),
    quotes_approved_month: Number(quotes?.approved_month ?? 0),
    quotes_approved_month_value: Number(quotes?.approved_month_cents ?? 0),
    returns_booked: Number(facts.returns_booked),
  };
  const owner = tenant.owner_user_id === userId;
  const tested = Number(facts.tested) === 1;
  const baseIssues: ReadinessIssue[] = [...(access.issues ?? [])];
  if (!tested) {
    baseIssues.push({
      code: 'first_test',
      blocks: [],
      scope: 'attendance',
      target: readinessTarget('atendimento', { section: 'simulation' }),
    });
  }
  const allIssues = sortReadinessIssues(baseIssues);
  const pausedReady =
    !access.can_operate &&
    Object.values(access.channels).some((channel) => channel.connected && channel.ready);
  const pack = resolveNichePack(presetId, tenant.niche_template ?? null);
  const suggestedOffers = unadoptedSuggestedOffers(pack, tenant.catalog);
  const numbers = pack.homeNumbers.map((id) => ({ id, value: Number(values[id] ?? 0) }));
  // Quem só acompanha recebe os números; passos, pendências e ajustes são de quem cuida.
  if (!canManage)
    return {
      preset_id: presetId,
      niche_template: tenant.niche_template ?? null,
      live: access.can_operate,
      journey: [],
      pending: [],
      numbers,
      can_rebuild: false,
      growth: [],
      product_requests: 0,
      owner_questions: [],
      quick_actions: [],
    };
  return {
    preset_id: presetId,
    niche_template: tenant.niche_template ?? null,
    live: access.can_operate,
    journey,
    pending,
    numbers,
    can_rebuild: owner && Number(facts.still_empty) === 1,
    growth: owner ? [...recipe.growsTo] : [],
    product_requests: recipe.growsTo.length ? Number(facts.product_requests) : 0,
    owner_questions: questions,
    quick_actions: homeQuickActions(presetId, canManage),
    issues: blockingIssues(allIssues),
    recommendations: recommendationIssues(allIssues),
    paused_ready: pausedReady,
    ...(suggestedOffers.length ? { suggested_offers: suggestedOffers } : {}),
  };
}
