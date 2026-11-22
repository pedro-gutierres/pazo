import type { BotConfig, ChannelAttendanceConfig } from './types';

const BUSINESS_FIELDS = [
  'clinic_name', 'doctor_name', 'doctor_cro',
  'schedule_days', 'hours', 'holiday_service', 'address', 'parking',
  'payment_methods', 'insurance', 'procedure_items', 'procedures',
  'custom_procedures', 'initial_consultation', 'specialties', 'extra',
  'delay_tolerance', 'clinical_rules', 'emergency_contact',
] as const;

export function channelConfig(cfg: BotConfig, channel: string): ChannelAttendanceConfig {
  const funnelId = cfg.channels?.[channel]?.funnel_id;
  return typeof funnelId === 'string' ? { funnel_id: funnelId } : {};
}

export function validateConfigPatch(patch: Record<string, unknown>, area: 'business' | 'channel') {
  const allowed: readonly string[] = area === 'business' ? BUSINESS_FIELDS : ['funnel_id'];
  if (Object.keys(patch).some(key => !allowed.includes(key))) throw new Error('Campos de configuração inválidos.');
  if (area === 'business') {
    const offers = patch.procedure_items;
    if (offers != null && (!Array.isArray(offers) || offers.some(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return true;
      return item.kind !== undefined && !['physical', 'digital', 'service'].includes(item.kind);
    }))) throw new Error('Informe um tipo válido para cada oferta.');
    return;
  }

  const funnelId = patch.funnel_id;
  if (funnelId != null && (typeof funnelId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(funnelId))) {
    throw new Error('Funil inválido.');
  }
}
