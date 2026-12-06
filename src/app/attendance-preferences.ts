import {
  emptyAttendanceSettings,
  readAttendanceSettings,
  type AttendanceSettings,
} from '../attendance';
import {
  bookingSteps,
  productSteps,
  supportSteps,
  loadWorkspaceRules,
  type ResolvedRule,
} from '../rules';
import { AppError } from '../shared/errors';
import type { Tenant } from '../shared/types';
import type {
  AttendanceSelection,
  AttendanceSelectionSource,
} from './attendance-selection-contract';

const channels = ['whatsapp', 'instagram'] as const;

export async function availableAttendanceSources(db: D1Database, tenant: Tenant) {
  if (
    tenant.attendance_selection_snapshot ||
    (tenant.vertical !== 'agenda' && tenant.vertical !== 'store')
  )
    return [];
  const rules = await loadWorkspaceRules(db, tenant.id, tenant.channels);
  return channels.flatMap((channel) => {
    const rule = rules[channel];
    if (!rule) return [];
    const allow = tenant.channels[channel]?.allow_catalog_actions === true;
    if (
      channel === 'instagram' &&
      rule.id === rules.whatsapp?.id &&
      allow === (tenant.channels.whatsapp?.allow_catalog_actions === true)
    )
      return [];
    return [
      {
        source: { channel, rule_id: rule.id, updated_at: rule.updated_at, name: rule.name },
        rule,
        allow,
      },
    ];
  });
}

export type AttendanceSource = Awaited<ReturnType<typeof availableAttendanceSources>>[number];

export function chooseAttendanceSource(
  sources: AttendanceSource[],
  requested?: AttendanceSelectionSource,
): AttendanceSource | undefined {
  if (!requested && sources.length <= 1) return sources[0];
  const matching =
    requested &&
    sources.find(
      ({ source }) =>
        source.channel === requested.channel &&
        source.rule_id === requested.rule_id &&
        source.updated_at === requested.updated_at,
    );
  if (matching) return matching;
  throw new AppError(
    409,
    'ATTENDANCE_SOURCE_CHANGED',
    sources.length > 1 && !requested
      ? 'Escolha de qual canal quer aproveitar as preferências.'
      : 'As preferências do canal mudaram. Atualize a página antes de salvar.',
  );
}

export function suggestedAttendanceSelection(
  tenant: Tenant,
  source?: AttendanceSource,
): AttendanceSelection | null {
  if (!source) return null;
  const { rule } = source;
  const common = { updated_at: null, allow_catalog_actions: source.allow };
  const booking = bookingSteps(rule);
  const sales = productSteps(rule);
  if (tenant.vertical === 'agenda' && booking)
    return { ...common, vertical: 'agenda', ...pickAgendaOffers(booking) };
  if (tenant.vertical === 'store' && sales)
    return { ...common, vertical: 'store', products: sales.products };
  return null;
}

function pickAgendaOffers(steps: { service_ids: string[]; delay_tolerance?: string }) {
  return { service_ids: steps.service_ids, delay_tolerance: steps.delay_tolerance };
}

export function applyAttendanceOfferPreferences(
  selection: AttendanceSelection,
  rule?: ResolvedRule,
): AttendanceSelection {
  const booking = bookingSteps(rule);
  const sales = productSteps(rule);
  if (selection.vertical === 'agenda' && booking)
    return { ...selection, delay_tolerance: selection.delay_tolerance ?? booking.delay_tolerance };
  if (selection.vertical === 'store' && sales) {
    const guidance = new Map(sales.products.map((item) => [item.id, item.guidance]));
    return {
      ...selection,
      products: selection.products.map((item) => ({
        ...item,
        guidance: item.guidance ?? guidance.get(item.id),
      })),
    };
  }
  return selection;
}

export function importAttendancePreferences(
  tenant: Tenant,
  rule: ResolvedRule,
): AttendanceSettings {
  const stored = readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id);
  if (tenant.attendance_settings_snapshot && !stored)
    throw new AppError(
      409,
      undefined,
      'Revise as preferências do atendimento antes de salvar as ofertas.',
    );
  const settings = stored ?? emptyAttendanceSettings;
  return {
    updated_at: settings.updated_at,
    behavior: { ...rule.behavior, ...settings.behavior },
    faq_items: settings.faq_items.length ? settings.faq_items : (rule.steps.faq_items ?? []),
    objections: settings.objections.length
      ? settings.objections
      : 'objections' in rule.steps
        ? (rule.steps.objections ?? [])
        : [],
    escalation: stored?.escalation ?? supportSteps(rule)?.escalation_rule,
  };
}
