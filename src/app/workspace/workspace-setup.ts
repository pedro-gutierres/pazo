// O que um negócio novo já respondeu nos passos do Início, lido de onde cada resposta mora.

import { tenantConfig } from '../../account';
import { listProfessionals } from '../../agenda';
import { DEFAULT_ATTENDANCE_PROFILE_ID } from '../../attendance';
import { catalogPendingCodes, catalogPriceCents } from '../../catalog';
import { loadConsultiveRuleForProfile, qualificationSteps } from '../../rules';
import { BUSINESS_PRESETS, catalogItemPage, type PresetId } from '../../shared/business-presets';
import { type NichePack, resolveNichePack, suggestedOfferKey } from '../../shared/niche-packs';
import {
  type SetupStep,
  scheduleToSetupHours,
  setupQuestionsAnswered,
  setupSteps,
} from '../../shared/setup-steps';
import type { CatalogItem, StoredCatalogItem, SupportedChannel, Tenant } from '../../shared/types';
import { ordersOperations, quotesOperations } from '../runtime/verticals-registry';
import type { loadWorkspaceAccess } from './onboarding';
import { hasPreparedAgenda } from './workspace-readiness';
import type { SetupDelivery, SetupOffer, WorkspaceSetup } from './workspace-setup-contract';

type Access = Awaited<ReturnType<typeof loadWorkspaceAccess>>;

export const setupPack = (tenant: Tenant, presetId: PresetId): NichePack =>
  resolveNichePack(presetId, tenant.niche_template ?? null);

/** Itens ativos da página principal: o produto do salão, por exemplo, não entra nos passos. */
export function setupItems(tenant: Tenant, presetId: PresetId): StoredCatalogItem[] {
  const page = BUSINESS_PRESETS[presetId].offerPages[0]!.page;
  return tenant.catalog.filter(
    (item): item is StoredCatalogItem =>
      Boolean(item.id) && item.checked !== false && catalogItemPage(presetId, item) === page,
  );
}

/** Quem atende, a começar por quem foi cadastrado primeiro: quem criou o negócio. */
export const setupPeople = async (db: D1Database, tenantId: string) =>
  (await listProfessionals(db, tenantId, true)).sort((a, b) => a.id - b.id);

const amount = (cents: number) => (cents > 0 ? (cents / 100).toFixed(2).replace('.', ',') : '');

export const offerRow = (item: CatalogItem): SetupOffer => ({
  id: item.id,
  ...(item.suggestion_key ? { key: item.suggestion_key } : {}),
  name: item.name,
  price: amount(catalogPriceCents(item) ?? 0),
  ...(item.price_type === 'from' ? { from: true } : {}),
  ...(item.price_type === 'by_option'
    ? { unpriced: 'options' as const }
    : item.pricing === 'free'
      ? { unpriced: 'free' as const }
      : {}),
  ...(item.vertical === 'store'
    ? { note: item.note ?? '', link: item.checkout_url ?? '', digital: item.kind === 'digital' }
    : {}),
});

/** Canais que o dono escolheu; quem já conectou sem escolher fica com o que conectou. */
export function setupChannels(tenant: Tenant, access: Access) {
  const connected = (['whatsapp', 'instagram'] as const).filter(
    (channel) => access.channels[channel].connected,
  );
  const choice =
    tenantConfig(tenant).contact_channels ??
    (connected.length > 1 ? ('both' as const) : (connected[0] ?? null));
  const chosen: SupportedChannel[] =
    choice === 'both' ? ['whatsapp', 'instagram'] : choice ? [choice] : [];
  return {
    choice,
    chosen,
    done: chosen.length > 0 && chosen.every((channel) => connected.includes(channel)),
  };
}

export async function loadWorkspaceSetup(
  db: D1Database,
  tenant: Tenant,
  presetId: PresetId,
  access: Access,
): Promise<WorkspaceSetup> {
  const pack = setupPack(tenant, presetId);
  const steps = setupSteps(presetId, tenant.niche_template);
  const config = tenantConfig(tenant);
  const has = (kind: SetupStep['kind']) => steps.some((step) => step.kind === kind);
  const [people, orders, quotes, rule] = await Promise.all([
    has('schedule') ? setupPeople(db, tenant.id) : [],
    has('delivery')
      ? ordersOperations.getAttendanceState(db, tenant.id, tenant.niche_template)
      : null,
    steps.some((step) => step.deposit) ? quotesOperations.getAttendanceState(db, tenant.id) : null,
    has('lead_questions')
      ? loadConsultiveRuleForProfile(db, tenant.id, DEFAULT_ATTENDANCE_PROFILE_ID)
      : null,
  ]);

  const items = setupItems(tenant, presetId);
  const channels = setupChannels(tenant, access);
  const answers = config.niche_answers ?? {};
  const prepared = hasPreparedAgenda(tenant);
  const [first] = people;
  const hours = has('schedule')
    ? prepared && first
      ? {
          days: (JSON.parse(first.working_days) as number[]).map(Number).sort((a, b) => a - b),
          start: first.start_hour,
          end: first.end_hour,
        }
      : null
    : scheduleToSetupHours(config.schedule_days);

  const zones = orders?.zones.filter((zone) => zone.active) ?? [];
  const deliveryDone = Boolean(
    orders &&
      (!orders.attendance.accepts_delivery || zones.length > 0) &&
      (orders.attendance.pix_key.trim() || orders.attendance.accepts_pay_on_delivery),
  );
  const delivery: SetupDelivery | null =
    orders && deliveryDone
      ? {
          mode: !orders.attendance.accepts_pickup
            ? 'delivery'
            : orders.attendance.accepts_delivery
              ? 'both'
              : 'pickup',
          zones: zones.map(({ id, name, fee_cents }) => ({ id, name, fee: amount(fee_cents) })),
          minutes: zones[0]?.estimated_minutes ?? 45,
          pix: Boolean(orders.attendance.pix_key.trim()),
          pix_key: orders.attendance.pix_key,
          on_delivery: orders.attendance.accepts_pay_on_delivery,
        }
      : null;

  const done = (step: SetupStep): boolean => {
    switch (step.kind) {
      case 'channels':
        return channels.done;
      case 'offers':
        return items.some((item) => catalogPendingCodes(item).length === 0);
      case 'schedule':
        return prepared;
      case 'delivery':
        return deliveryDone;
      case 'lead_questions':
        return Boolean(rule);
      case 'questions':
        return (!step.hours || hours !== null) && setupQuestionsAnswered(step, pack, answers);
    }
  };

  return {
    steps: steps.map((step) => ({ id: step.id, done: done(step) })),
    channels: {
      choice: channels.choice,
      whatsapp: access.channels.whatsapp.connected
        ? (access.channels.whatsapp.account_label ?? 'Conectado')
        : null,
      instagram: access.channels.instagram.connected
        ? (access.channels.instagram.account_label ?? 'Conectado')
        : null,
    },
    offers: items.map(offerRow),
    suggestions: pack.suggestedOffers.map((offer) => ({
      key: suggestedOfferKey(pack.id, offer),
      name: offer.name,
      price: '',
      ...(offer.price_type === 'from' ? { from: true } : {}),
      ...(BUSINESS_PRESETS[presetId].vertical === 'store'
        ? { note: '', link: '', digital: offer.category === 'Digitais' }
        : {}),
    })),
    fulfillment: items.find((item) => item.fulfillment?.trim())?.fulfillment ?? '',
    people: first ? { me: first.name, others: people.slice(1).map((person) => person.name) } : null,
    hours,
    delivery,
    answers,
    deposit:
      quotes && done(steps.find((step) => step.deposit)!)
        ? { percent: quotes.attendance.deposit_percent, pix_key: quotes.attendance.pix_key }
        : null,
    lead_questions: qualificationSteps(rule)?.qualification_questions ?? [],
  };
}
