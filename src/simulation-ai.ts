import { attendanceCatalog, catalogCheckoutReply } from './catalog';
import { cleanAssistantHistory, redactAssistantText, redactSecrets, withoutActionTags } from './assistant-text';
import { attendanceAction, hasQualifiedLead, type SimulationAction } from './attendance-actions';
import { classifyAttendanceIntent, clarifyAttendance, funnelForAttendanceIntent } from './attendance-intent';
import { assistFromCatalog, catalogBookingTime } from './attendance-catalog';
import { channelConfig } from './channel-config';
import { parseWorkspaceModules } from './workspace-modules';
import { tenantConfig } from "./access";
import { askAssistantClaude, type ChatTurn, type SimulationAttachment } from "./claude";
import { buildSystemPromptParts } from "./prompt";
import type { SupportedChannel } from './channels';
import { resolveAttendance, funnelMeeting, funnelWhatsAppLink, type FunnelDefinition } from './funnel-contract';
import type { BotConfig, Env, Tenant } from "./types";

function shorten(text: unknown, max = 240): string | undefined {
  return typeof text === "string" ? withoutActionTags(redactAssistantText(text)).slice(0, max) || undefined : undefined;
}

function simulationConfig(config: BotConfig): BotConfig {
  const procedures = Array.isArray(config.procedure_items) ? config.procedure_items.slice(0, 100) : [];
  const custom = Array.isArray(config.custom_procedures) ? config.custom_procedures.slice(0, 100) : [];
  return {
    clinic_name: shorten(config.clinic_name, 160) || "nosso negócio",
    doctor_name: shorten(config.doctor_name),
    doctor_cro: shorten(config.doctor_cro),
    specialties: Array.isArray(config.specialties) ? config.specialties.slice(0, 30).flatMap(value => shorten(value, 120) || []) : [],
    procedures: Array.isArray(config.procedures) ? config.procedures.slice(0, 100).flatMap(value => shorten(value, 120) || []) : [],
    procedure_items: procedures.flatMap(item => {
      const name = shorten(item?.name, 160);
      if (!name) return [];
      return { id: item.id, name, checked: item.checked !== false, kind: item.kind, duration: shorten(item.duration, 40),
        price: shorten(item.price, 120), currency: item.currency, note: shorten(item.note), pricing: item.pricing,
        advance_payment: item.advance_payment, payment_methods: item.payment_methods,
        payment_instructions: shorten(item.payment_instructions, 1000) };
    }),
    custom_procedures: custom.flatMap(item => {
      const name = shorten(item?.name, 160);
      if (!name) return [];
      return { name, duration: shorten(item.duration, 40), price: shorten(item.price, 120), note: shorten(item.note) };
    }),
    insurance: shorten(config.insurance),
    address: shorten(config.address),
    parking: shorten(config.parking),
    hours: shorten(config.hours),
    holiday_service: typeof config.holiday_service === "boolean" ? config.holiday_service : undefined,
    delay_tolerance: shorten(config.delay_tolerance),
    emergency_contact: typeof config.emergency_contact === "string" ? redactSecrets(config.emergency_contact).slice(0, 240) : undefined,
    clinical_rules: shorten(config.clinical_rules, 700),
    extra: shorten(config.extra, 700),
  };
}

function simulationFunnel(funnel: FunnelDefinition | null): FunnelDefinition | null {
  if (!funnel) return null;
  const sanitize = (value: unknown): unknown => {
    if (typeof value === 'string') return withoutActionTags(redactAssistantText(value));
    if (Array.isArray(value)) return value.map(sanitize);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitize(item)]));
    }
    return value;
  };
  // Sanitizing strings preserves the validated structure, including its discriminator.
  return { objective_type: funnel.objective_type, steps: sanitize(funnel.steps), behavior: sanitize(funnel.behavior) } as FunnelDefinition;
}

export async function askPatientSimulation(env: Env, tenant: Tenant, history: ChatTurn[], channel: SupportedChannel = 'whatsapp', attachment?: SimulationAttachment, selectedFunnel: FunnelDefinition | null = null): Promise<{ reply: string; action?: SimulationAction }> {
  const latest = history.at(-1);
  const recent = cleanAssistantHistory(history);
  if (latest?.role === 'user' && recent.length) recent[recent.length - 1].content = redactAssistantText(latest.content).trim();
  const { intent, catalog: request } = await classifyAttendanceIntent(recent,
    (instructions, turns) => askAssistantClaude(env, 'simulation', instructions, turns, attachment));
  const modules = parseWorkspaceModules(tenant);
  const original = tenantConfig(tenant);
  const alternative = assistFromCatalog({
    config: original, funnel: selectedFunnel, intent, request, history: recent,
    allowActions: channelConfig(original, channel).allow_catalog_actions === true,
    canBook: Boolean(modules.agenda && tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request'),
    simulation: true,
  });
  if (alternative) {
    if ('booking' in alternative) return { reply: 'Exemplo de reserva para ' + catalogBookingTime(alternative.booking.scheduledAt) + '.', action: 'schedule' };
    return { reply: redactAssistantText(alternative.text), ...(alternative.handoff ? { action: 'handoff' } : {}) };
  }
  if (intent === 'clarify') return { reply: clarifyAttendance };
  const effectiveFunnel = funnelForAttendanceIntent(selectedFunnel, intent);
  const catalog = attendanceCatalog(original, effectiveFunnel);
  const config = simulationConfig(catalog.config);
  const funnel = simulationFunnel(catalog.funnel);
  const attendance = resolveAttendance(funnel, modules.agenda);
  const system = buildSystemPromptParts(config, { simulation: true, support: intent === 'support', modules, agendaEnabled: modules.agenda, funnel }, channel);
  const text = await askAssistantClaude(env, "simulation", system, recent, attachment);
  const reply = catalogCheckoutReply(redactSecrets(withoutActionTags(text)), original, effectiveFunnel);
  if (!reply) throw new Error("CLAUDE_EMPTY_RESPONSE");
  const transfer = attendanceAction(text, 'TRANSFERIR');
  const booking = attendanceAction(text, 'AGENDAR');
  const reason = transfer?.reason;
  const time = booking?.scheduled_at;
  const name = attendanceAction(text, 'CONFIRMAR')?.patient_name;
  if (intent === 'funnel' && attendance.canHandoff && hasQualifiedLead(funnel, transfer) && typeof reason === 'string' && reason.trim()) {
    const withContact = Boolean(funnelWhatsAppLink(effectiveFunnel));
    return { reply: withContact ? reply + '\n\nContato de WhatsApp (exemplo): https://example.com/whatsapp' : reply, action:'handoff' };
  }
  if (attendance.canSchedule && hasQualifiedLead(funnel, booking) && typeof time === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(time)) {
    const withRoom = funnelMeeting(funnel)?.attendance_mode === 'local_agenda_with_room_link';
    return { reply: withRoom ? reply + '\n\nLink da sala (exemplo): https://example.com/sala' : reply, action:'schedule' };
  }
  if (attendance.canSchedule && typeof name === 'string' && name.trim()) return { reply, action:'confirm' };
  return { reply };
}
