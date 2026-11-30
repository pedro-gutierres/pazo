import type { BotConfig, ChannelAttendanceConfig } from '../../shared/types';

const BUSINESS_FIELDS = [
  'clinic_name',
  'team_structure',
  'solo_identity_mode',
  'service_mode',
  'has_physical_address',
  'hours_mode',
  'online_service_details',
  'solo_profile_name',
  'solo_break_enabled',
  'solo_break_start',
  'solo_break_end',
  'doctor_name',
  'doctor_cro',
  'schedule_days',
  'hours',
  'holiday_service',
  'address',
  'parking',
  'insurance',
  'procedure_items',
  'specialties',
  'extra',
  'delay_tolerance',
  'clinical_rules',
  'emergency_contact',
] as const;

const TIME_HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function channelConfig(
  cfg: BotConfig,
  channel: string,
  phoneNumberId?: string,
): ChannelAttendanceConfig {
  const selected = cfg.channels?.[channel];
  return {
    ...(typeof selected?.rule_id === 'string' ? { rule_id: selected.rule_id } : {}),
    ...(channel === 'whatsapp' &&
    phoneNumberId &&
    selected?.typing_indicator_phone_id === phoneNumberId
      ? { typing_indicator: true }
      : {}),
    ...(selected?.allow_catalog_actions === true ? { allow_catalog_actions: true } : {}),
  };
}

export function validateConfigPatch(patch: Record<string, unknown>, area: 'business' | 'channel') {
  const allowed: readonly string[] =
    area === 'business'
      ? BUSINESS_FIELDS
      : ['rule_id', 'allow_catalog_actions', 'typing_indicator'];
  if (Object.keys(patch).some((key) => !allowed.includes(key)))
    throw new Error('Campos de configuração inválidos.');
  if (area === 'business') {
    if (patch.team_structure != null && !['solo', 'team'].includes(String(patch.team_structure))) {
      throw new Error('Informe se você trabalha sozinho ou possui equipe.');
    }
    if (
      patch.solo_identity_mode != null &&
      !['personal', 'brand'].includes(String(patch.solo_identity_mode))
    ) {
      throw new Error('Informe se você atende com seu próprio nome ou com uma marca.');
    }
    if (
      patch.service_mode != null &&
      !['in_person', 'online', 'hybrid'].includes(String(patch.service_mode))
    ) {
      throw new Error('Informe um formato de atendimento válido.');
    }
    if (patch.has_physical_address != null && typeof patch.has_physical_address !== 'boolean') {
      throw new Error('Informe se o negócio possui endereço físico.');
    }
    if (patch.hours_mode != null && !['scheduled', 'always'].includes(String(patch.hours_mode))) {
      throw new Error('Informe um modo de horários válido.');
    }
    if (
      patch.online_service_details != null &&
      (typeof patch.online_service_details !== 'string' ||
        patch.online_service_details.length > 600)
    ) {
      throw new Error('As informações de atendimento online devem ter até 600 caracteres.');
    }
    if (
      patch.solo_profile_name != null &&
      (typeof patch.solo_profile_name !== 'string' ||
        patch.solo_profile_name.trim().length < 2 ||
        patch.solo_profile_name.trim().length > 120)
    ) {
      throw new Error('Informe o seu nome com 2 a 120 caracteres.');
    }
    if (patch.solo_break_enabled != null && typeof patch.solo_break_enabled !== 'boolean') {
      throw new Error('Informe se você faz pausa para almoço.');
    }
    if (
      patch.solo_break_start != null &&
      (typeof patch.solo_break_start !== 'string' || !TIME_HHMM.test(patch.solo_break_start))
    ) {
      throw new Error('Informe um horário válido de início do almoço.');
    }
    if (
      patch.solo_break_end != null &&
      (typeof patch.solo_break_end !== 'string' || !TIME_HHMM.test(patch.solo_break_end))
    ) {
      throw new Error('Informe um horário válido de término do almoço.');
    }
    if (patch.solo_break_enabled === true) {
      if (
        typeof patch.solo_break_start !== 'string' ||
        typeof patch.solo_break_end !== 'string' ||
        patch.solo_break_start >= patch.solo_break_end
      ) {
        throw new Error('Informe o início e o término da pausa para almoço corretamente.');
      }
    }
    const offers = patch.procedure_items;
    if (
      offers != null &&
      (!Array.isArray(offers) ||
        offers.some((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return true;
          return item.kind !== undefined && !['physical', 'digital', 'service'].includes(item.kind);
        }))
    )
      throw new Error('Informe um tipo válido para cada oferta.');
    return;
  }

  const ruleId = patch.rule_id;
  if (
    Object.hasOwn(patch, 'allow_catalog_actions') &&
    typeof patch.allow_catalog_actions !== 'boolean'
  )
    throw new Error('Informe se o canal pode vender e agendar fora da regra.');
  if (Object.hasOwn(patch, 'typing_indicator') && typeof patch.typing_indicator !== 'boolean')
    throw new Error('Informe se o WhatsApp deve mostrar o indicador de digitação.');
  if (ruleId != null && (typeof ruleId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(ruleId))) {
    throw new Error('Regra inválida.');
  }
}
