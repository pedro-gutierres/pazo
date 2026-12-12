// Início do negócio: jornada até a IA atender e, depois, o resumo do dia. Junta Agenda, catálogo,
// Pedidos, Orçamentos, canais e atendimento, por isso mora na camada de composição.
import {
  BUSINESS_PRESETS,
  catalogItemPage,
  OFFER_PAGE_TABS,
  type HomeNumberId,
  type HomeStepId,
  type PresetId,
} from '../shared/business-presets';
import { AppError } from '../shared/errors';
import { resolveNichePack } from '../shared/niche-packs';
import type { Env, Tenant } from '../shared/types';
import { getClientVertical } from '../shared/vertical-contract';
import { configuredOAuthAdapter, findIntegrationConnection } from '../integrations';
import { listOpenOwnerQuestions } from '../attendance';
import { countManuallyConfirmedCharges } from '../payments';
import { loadWorkspaceAccess } from './onboarding';
import { periodRange } from './overview';
import { workspaceMetrics } from './overview-repo';
import { ordersOperations, quotesOperations } from './verticals-registry';
import type {
  HomePending,
  HomeQuickAction,
  HomeStep,
  WorkspaceHome,
} from './workspace-home-contract';
import { workspaceHomeFacts } from './workspace-home-repo';
import { hasPreparedAgenda } from './workspace-readiness';

type Access = Awaited<ReturnType<typeof loadWorkspaceAccess>>;

/** Primeira página de oferta do modelo que ainda não tem nada no atendimento. */
function missingOfferTab(tenant: Tenant, presetId: PresetId): string | null {
  for (const { page } of BUSINESS_PRESETS[presetId].offerPages) {
    const filled = tenant.catalog.some(
      (item) =>
        item.checked !== false &&
        Boolean(item.name?.trim()) &&
        catalogItemPage(presetId, item) === page,
    );
    if (!filled) return OFFER_PAGE_TABS[page];
  }
  return null;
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
      const missing = missingOfferTab(tenant, presetId);
      return {
        id,
        done: missing === null,
        tab: missing ?? OFFER_PAGE_TABS[BUSINESS_PRESETS[presetId].offerPages[0]!.page],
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
      return { id, done: delivery && payment, tab: 'atendimento' };
    }
    case 'deposit_pix': {
      const { attendance } = await quotesOperations.getAttendanceState(db, tenant.id);
      return {
        id,
        done: Boolean(attendance.pix_key.trim()),
        tab: 'atendimento',
        optional: true,
      };
    }
    case 'qualification':
      return { id, done: channels.some((channel) => channel.rule), tab: 'atendimento' };
    case 'test':
      return { id, done: tested, tab: 'atendimento' };
    case 'connect': {
      const connected = channels.some((channel) => channel.connected);
      return {
        id,
        done: access.can_operate,
        tab: connected ? 'atendimento' : 'conexoes/whatsapp',
      };
    }
  }
}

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
  const journey = await Promise.all(
    recipe.homeJourney.map((id) =>
      journeyStep(db, id, tenant, presetId, access, Number(facts.tested) === 1),
    ),
  );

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
  add('online_payments', manualPix, 'conexoes');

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
  return {
    preset_id: presetId,
    niche_template: tenant.niche_template ?? null,
    live: access.can_operate,
    journey,
    pending,
    numbers: resolveNichePack(presetId, tenant.niche_template ?? null).homeNumbers.map((id) => ({
      id,
      value: Number(values[id] ?? 0),
    })),
    can_rebuild: owner && Number(facts.still_empty) === 1,
    growth: owner ? [...recipe.growsTo] : [],
    product_requests: recipe.growsTo.length ? Number(facts.product_requests) : 0,
    owner_questions: questions,
    quick_actions: homeQuickActions(presetId, canManage),
  };
}
