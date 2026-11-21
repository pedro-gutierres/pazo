import type { BotConfig, ChannelAttendanceConfig } from './types';
import { funnelMeeting, isServiceBooking, type FunnelDefinition } from './funnel-contract';

export const CHANNEL_FIELDS = [
  'tone', 'voice_replies', 'voice_id', 'price_strategy', 'prices_note',
  'unfilled_fallback', 'send_secondary_contact_on_finish',
  'message_style', 'emoji_style', 'booking_guidance', 'custom_instructions',
  'funnel_id', 'advanced_prompt', 'response_delay_seconds', 'split_messages',
] as const;

export const BUSINESS_FIELDS = [
  'clinic_name', 'doctor_name', 'doctor_cro',
  'schedule_days', 'hours', 'holiday_service', 'address', 'parking',
  'payment_methods', 'insurance', 'procedure_items', 'procedures',
  'custom_procedures', 'initial_consultation', 'specialties', 'extra',
  'delay_tolerance', 'clinical_rules', 'emergency_contact',
] as const;

export function channelConfig(cfg: BotConfig, channel: string): ChannelAttendanceConfig {
  return cfg.channels?.[channel] || {};
}

export { funnelObjectives as attendanceObjectives } from './funnel-contract';

export function conversionUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
}

export function resolveAttendance(cfg: BotConfig, channel: string, agenda: boolean, funnel?: FunnelDefinition | null) {
  const attendance = channelConfig(cfg, channel);
  const delay = attendance.response_delay_seconds;
  const meeting = funnelMeeting(funnel);
  const requiresAgenda = isServiceBooking(funnel) || Boolean(meeting);
  return {
    ...attendance,
    response_delay_seconds: Number.isInteger(delay) ? Math.min(180, Math.max(0, delay!)) : 90,
    split_messages: attendance.split_messages === true,
    requiresAgenda,
    canSchedule: agenda && requiresAgenda,
    canHandoff: (funnel?.objective_type === 'qualify_handoff' && funnel.steps.attendance_mode === 'chat')
      || (funnel?.objective_type === 'support_triage' && Boolean(funnel.steps.escalation_rule)),
  };
}

export function normalizeStudioPatch(patch: Record<string, unknown>, area: 'business' | 'channel') {
  if (area === 'business') {
    const offers = patch.procedure_items;
    if (offers != null && (!Array.isArray(offers) || offers.some(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return true;
      return item.kind !== undefined && !['physical', 'digital', 'service'].includes(item.kind);
    }))) throw new Error('Informe um tipo válido para cada oferta.');
    return;
  }

  const { funnel_id: funnelId, response_delay_seconds: delay, split_messages: split } = patch;
  if (funnelId != null && (typeof funnelId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(funnelId))) {
    throw new Error('Funil inválido.');
  }
  if (delay != null && (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 0 || delay > 180)) throw new Error('Informe uma espera inteira de 0 a 180 segundos.');
  if (split != null && typeof split !== 'boolean') throw new Error('Opção de divisão inválida.');
  for (const [key, limit] of [['advanced_prompt', 4000], ['voice_id', 128]] as const) {
    const value = patch[key];
    if (value == null) continue;
    if (typeof value !== 'string' || value.length > limit) throw new Error(`Campo ${key} inválido.`);
    patch[key] = value.trim() || null;
  }
}
