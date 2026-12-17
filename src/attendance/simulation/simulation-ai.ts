import { tenantConfig } from '../../account';
import { businessOfferings } from '../../account';
import { parseWorkspaceModules } from '../../account';
import { listProfessionals } from '../../agenda';
import { formatBookingTime, professionalOffersService, serviceDepositCents } from '../../catalog';
import type { SupportedChannel } from '../../channels';
import {
  ruleMeeting,
  qualificationSteps,
  meetingAllowsProfessional,
  resolveAttendance,
  type AttendanceDefinition,
  type ResolvedRule,
  type RuleBehavior,
} from '../../rules';
import type { ChatTurn, SimulationAttachment } from '../../shared/claude';
import type { BotConfig, CatalogItem, Env, Tenant } from '../../shared/types';
import type { AttendanceSettings } from '../profiles/attendance-settings-contract';
import { readAttendanceSettings } from '../profiles/attendance-settings-repo';
import { runAttendanceEngine, type AttendanceRuntime } from '../engine/engine';
import { tenantNichePack } from '../prompt';
import type { ResolveOnlinePayment, ResolveRegisteredAttendance } from '../reply/reply-engine';
import { cleanAssistantHistory, redactAssistantText, withoutActionTags } from '../engine/text';

function shorten(text: unknown, max = 240): string | undefined {
  return typeof text === 'string'
    ? withoutActionTags(redactAssistantText(text)).slice(0, max) || undefined
    : undefined;
}

function simulationCatalog(items: readonly CatalogItem[]): CatalogItem[] {
  return items.slice(0, 100).flatMap((item) => {
    const name = shorten(item?.name, 160);
    if (!name) return [];
    return {
      id: item.id,
      name,
      checked: item.checked !== false,
      kind: item.kind,
      duration: shorten(item.duration, 40),
      modality: item.modality,
      price: shorten(item.price, 120),
      currency: item.currency,
      note: shorten(item.note),
      pricing: item.pricing,
      checkout_url: item.checkout_url,
      no_checkout_url: item.no_checkout_url,
      fulfillment: shorten(item.fulfillment, 1000),
      deposit_percent: item.deposit_percent,
      payment_methods: item.payment_methods,
      payment_instructions: shorten(item.payment_instructions, 1000),
    };
  });
}

export function simulationConfig(config: BotConfig): BotConfig {
  return {
    business_name: shorten(config.business_name, 160) || 'nosso negócio',
    team_structure:
      config.team_structure === 'solo' || config.team_structure === 'team'
        ? config.team_structure
        : undefined,
    solo_identity_mode:
      config.solo_identity_mode === 'personal' || config.solo_identity_mode === 'brand'
        ? config.solo_identity_mode
        : undefined,
    business_description: shorten(config.business_description, 300),
    offerings: Array.isArray(config.offerings)
      ? config.offerings.filter((item) => (businessOfferings as readonly string[]).includes(item))
      : undefined,
    service_location_details: shorten(config.service_location_details, 600),
    delivery_details: shorten(config.delivery_details, 800),
    hours_mode:
      config.hours_mode === 'scheduled' || config.hours_mode === 'always'
        ? config.hours_mode
        : undefined,
    online_service_details: shorten(config.online_service_details, 500),
    solo_profile_name: shorten(config.solo_profile_name, 120),
    solo_break_enabled:
      typeof config.solo_break_enabled === 'boolean' ? config.solo_break_enabled : undefined,
    solo_break_start: shorten(config.solo_break_start, 10),
    solo_break_end: shorten(config.solo_break_end, 10),
    address: shorten(config.address),
    niche_answers: config.niche_answers,
    parking: shorten(config.parking),
    hours: shorten(config.hours),
    holiday_service:
      typeof config.holiday_service === 'boolean' ? config.holiday_service : undefined,
    delay_tolerance: shorten(config.delay_tolerance),
  };
}

const RECORD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Record ids stay intact: one ending only in digits looks like a document number. */
export function sanitizeSimulationPrompt(value: unknown): unknown {
  if (typeof value === 'string' && RECORD_ID.test(value)) return value;
  if (typeof value === 'string') return withoutActionTags(redactAssistantText(value));
  if (Array.isArray(value)) return value.map(sanitizeSimulationPrompt);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitizeSimulationPrompt(item)]),
    );
  return value;
}

export interface ResolvedSimulationProfile {
  profileId: string;
  profileRevision: number;
  bindingRevision?: number | null;
  overrides: Partial<RuleBehavior>;
  rule: ResolvedRule | null;
  channelAccountId?: number | null;
}

/** O que `src/app/` entrega ao simulador: ferramentas do tipo de negócio, perfil e cobrança de mentira. */
export interface SimulationHooks {
  resolveRegistered?: ResolveRegisteredAttendance;
  resolveOnlinePayment?: ResolveOnlinePayment;
  resolveProfile?: (
    db: D1Database,
    tenant: Tenant,
    input: {
      attendanceId?: string;
      channelAccountId?: number;
      channel: SupportedChannel;
    },
  ) => Promise<ResolvedSimulationProfile>;
  behaviorOverrides?: Partial<RuleBehavior>;
}

export async function askContactSimulation(
  env: Env,
  tenant: Tenant,
  history: ChatTurn[],
  channel: SupportedChannel,
  attachment?: SimulationAttachment,
  selectedRule: ResolvedRule | null = null,
  returningCustomer = false,
  previous: { qualification?: number[]; offeredSlot?: string } = {},
  hooks: SimulationHooks = {},
) {
  const onlinePayment = await hooks.resolveOnlinePayment?.(env, tenant);
  const latest = history.at(-1);
  const recent = cleanAssistantHistory(history);
  const lastRecent = recent.at(-1);
  if (latest?.role === 'user' && lastRecent) {
    lastRecent.content = redactAssistantText(latest.content).trim();
  }

  const modules = parseWorkspaceModules(tenant);
  const original = tenantConfig(tenant);
  const allowCatalogActions = selectedRule?.allow_catalog_actions === true;
  const canBookCatalog = Boolean(
    modules.agenda &&
      tenant.agenda_ready_at &&
      tenant.schedule_mode &&
      tenant.schedule_mode !== 'request',
  );

  const meeting = ruleMeeting(selectedRule);
  // Como na produção: a IA vê a equipe real e consulta a agenda real; só a reserva é fictícia.
  const canBookAny =
    resolveAttendance(selectedRule, modules.agenda).canSchedule ||
    (allowCatalogActions && canBookCatalog);
  const professionals = canBookAny ? await listProfessionals(env.DB, tenant.id, true) : [];
  const sampleProfessional =
    (meeting
      ? professionals.find(
          (professional) =>
            meetingAllowsProfessional(meeting, professional.id) &&
            professionalOffersService(professional, meeting.service_id),
        )?.name
      : undefined) ?? 'Especialista (exemplo)';
  const questionCount = qualificationSteps(selectedRule)?.qualification_questions.length ?? 0;
  const evidence = new Set(previous.qualification);
  let offeredSlot = previous.offeredSlot;
  const sources = new Map<number, string>();
  if (questionCount)
    recent.forEach((turn, index) => {
      if (turn.role !== 'user') return;
      sources.set(index + 1, turn.content);
      turn.content = `[Mensagem ${index + 1}] ${turn.content}`;
    });
  const proposeMeeting: AttendanceRuntime['proposeMeeting'] = async ({ preferredAt }) => {
    offeredSlot = preferredAt || '2030-01-15 14:00';
    const formattedTime = formatBookingTime(offeredSlot);
    return {
      ok: true,
      scheduledAt: offeredSlot,
      formattedTime,
      professionalName: sampleProfessional,
      message: `Exemplo de horário disponível: ${formattedTime} com ${sampleProfessional}. Esse horário funciona para você?`,
    };
  };
  const runtime: AttendanceRuntime = {
    qualification: {
      answered: [...evidence],
      save: async ({ question_id, message_id, excerpt }) => {
        if (!sources.get(message_id)?.includes(excerpt)) return false;
        evidence.add(question_id);
        return true;
      },
    },
    hasPreviousMeetingOffer: async () => Boolean(offeredSlot),
    proposeMeeting,
    bookAppointment: async ({ offer, scheduledAt, isMeeting, professionalId }) => {
      if (isMeeting && offeredSlot !== scheduledAt) {
        const nextOffer = await proposeMeeting({ preferredAt: scheduledAt });
        return { ok: false, message: nextOffer.message, nextOffer };
      }
      if (isMeeting) offeredSlot = undefined;
      const formattedTime = formatBookingTime(scheduledAt);
      const professionalName =
        professionals.find((professional) => professional.id === professionalId)?.name ??
        sampleProfessional;
      const depositCents = onlinePayment ? serviceDepositCents(offer) : null;
      const payment = depositCents
        ? await onlinePayment?.requestLink({
            subjectType: 'appointment',
            subjectId: 'sim-appointment',
            subjectName: `Sinal · ${offer.name}`,
            amountCents: depositCents,
            contactId: null,
            conversationId: null,
          })
        : null;
      return {
        ok: true,
        scheduledAt,
        formattedTime,
        professionalName,
        message: `📅 ${offer.name} · ${formattedTime} · com ${professionalName} (simulação)`,
        ...(payment && depositCents ? { payment, depositCents } : {}),
      };
    },
    confirmAppointment: async () => ({
      ok: true,
      message: 'Confirmação de agendamento fictício registrada (simulação).',
    }),
  };

  const settings = readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id);
  const result = await runAttendanceEngine({
    env,
    mode: 'simulation',
    tenantId: tenant.id,
    channel,
    config: original,
    promptConfig: simulationConfig(original),
    catalog: tenant.catalog,
    promptCatalog: simulationCatalog(tenant.catalog),
    rule: selectedRule,
    settings,
    promptSettings: sanitizeSimulationPrompt(settings) as AttendanceSettings | undefined,
    behaviorOverrides: hooks.behaviorOverrides,
    promptRule: sanitizeSimulationPrompt(selectedRule) as AttendanceDefinition | null,
    modules,
    allowCatalogActions,
    canBookCatalog,
    scheduleMode: tenant.schedule_mode,
    registered: hooks.resolveRegistered?.(tenant, selectedRule, original, allowCatalogActions),
    onlinePayment,
    professionals,
    nichePack: tenantNichePack(tenant),
    returningCustomer,
    customerProfile: returningCustomer
      ? {
          name: 'Marina (perfil fictício)',
          tags: ['Cliente antigo (simulação)'],
          lastBooking: { service: 'Atendimento anterior (simulação)' },
        }
      : undefined,
    history: recent,
    attachments: attachment ? [attachment] : [],
    runtime,
  });

  if (!result) throw new Error('SIMULATION_ABORTED');

  const reply = [result.reply, result.followUpLink, ...(result.separateMessages ?? [])]
    .filter(Boolean)
    .join('\n\n');

  return {
    reply,
    ...(result.simulationAction ? { action: result.simulationAction } : {}),
    ...(questionCount ? { state: { qualification: [...evidence], offeredSlot } } : {}),
  };
}
