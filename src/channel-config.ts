import type { AttendanceObjective, BotConfig, ChannelAttendanceConfig } from './types';

export const CHANNEL_FIELDS = [
  'tone', 'voice_replies', 'voice_id', 'price_strategy', 'prices_note',
  'unfilled_fallback', 'send_secondary_contact_on_finish',
  'message_style', 'emoji_style', 'booking_guidance', 'custom_instructions',
  'objective', 'conversion_url', 'conversion_guidance', 'handoff_rules', 'advanced_prompt', 'response_delay_seconds', 'split_messages',
] as const;

export const BUSINESS_FIELDS = [
  'clinic_name', 'doctor_name', 'doctor_cro',
  'schedule_days', 'hours', 'holiday_service', 'address', 'parking',
  'payment_methods', 'insurance', 'procedure_items', 'procedures',
  'custom_procedures', 'initial_consultation', 'specialties', 'extra',
  'delay_tolerance', 'clinical_rules', 'emergency_contact',
  'qualification_questions', 'objections', 'faq_items',
] as const;

export function channelConfig(cfg: BotConfig, channel: string): ChannelAttendanceConfig {
  return cfg.channels?.[channel] || {};
}

export const attendanceObjectives = ['schedule', 'qualify_handoff', 'sell_link', 'support_triage'] as const;
export const playbookLimits = { qualification_questions: 10, objections: 20, faq_items: 30 } as const;

export function conversionUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {}
}

export function resolveAttendance(cfg: BotConfig, channel: string, agenda: boolean) {
  const attendance = channelConfig(cfg, channel);
  const saved = attendance.objective;
  const fallback: AttendanceObjective = agenda ? 'schedule' : 'qualify_handoff';
  const objective = saved && attendanceObjectives.includes(saved) && (agenda || saved !== 'schedule') ? saved : fallback;
  const delay = attendance.response_delay_seconds;
  const url = conversionUrl(attendance.conversion_url);
  return {
    ...attendance,
    objective,
    conversion_url: url,
    response_delay_seconds: Number.isInteger(delay) ? Math.min(180, Math.max(0, delay!)) : 90,
    split_messages: attendance.split_messages === true,
    canSchedule: agenda && objective === 'schedule',
    canHandoff: objective === 'qualify_handoff' || Boolean(attendance.handoff_rules?.trim()),
  };
}

function validText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
}

export function normalizeStudioPatch(patch: Record<string, unknown>, area: 'business' | 'channel') {
  if (area === 'business') {
    const offers = patch.procedure_items;
    if (offers != null && (!Array.isArray(offers) || offers.some(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return true;
      return item.kind !== undefined && !['physical', 'digital', 'service'].includes(item.kind);
    }))) throw new Error('Informe um tipo válido para cada oferta.');
    for (const field of Object.keys(playbookLimits) as (keyof typeof playbookLimits)[]) {
      const value = patch[field];
      if (value == null) continue;
      if (!Array.isArray(value) || value.length > playbookLimits[field]) throw new Error(`Limite inválido para ${field}.`);
      if (field === 'qualification_questions') {
        if (!value.every(item => validText(item, 300))) throw new Error('Informe perguntas válidas de até 300 caracteres.');
        patch[field] = value.map(item => item.trim());
      } else {
        const [left, right] = field === 'objections' ? ['trigger','response'] : ['question','answer'];
        patch[field] = value.map(item => {
          if (!item || typeof item !== 'object' || Array.isArray(item) || !validText(item[left], 300) || !validText(item[right], 1000)) {
            throw new Error(`Preencha os dois campos em ${field}.`);
          }
          return { [left]: item[left].trim(), [right]: item[right].trim() };
        });
      }
    }
    return;
  }

  const { objective, response_delay_seconds: delay, split_messages: split, conversion_url: url } = patch;
  if (objective != null && !attendanceObjectives.includes(objective as AttendanceObjective)) throw new Error('Objetivo inválido.');
  if (delay != null && (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 0 || delay > 180)) throw new Error('Informe uma espera inteira de 0 a 180 segundos.');
  if (split != null && typeof split !== 'boolean') throw new Error('Opção de divisão inválida.');
  if (url != null) {
    const normalized = conversionUrl(url);
    if (!normalized) throw new Error('Informe um link HTTP ou HTTPS válido.');
    patch.conversion_url = normalized;
  }
  for (const [key, limit] of [['advanced_prompt', 4000], ['handoff_rules', 2000], ['conversion_guidance', 500], ['voice_id', 128]] as const) {
    const value = patch[key];
    if (value == null) continue;
    if (typeof value !== 'string' || value.length > limit) throw new Error(`Campo ${key} inválido.`);
    patch[key] = value.trim() || null;
  }
}
