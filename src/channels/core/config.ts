import { validateBusinessPatch } from '../../account';
import type { ChannelAttendanceConfig, SupportedChannel } from '../../shared/types';

export function channelConfig(
  channels: Partial<Record<SupportedChannel, ChannelAttendanceConfig>> | undefined,
  channel: SupportedChannel,
  phoneNumberId?: string | null,
): ChannelAttendanceConfig {
  const selected = channels?.[channel];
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

export function validateChannelPatch(patch: Record<string, unknown>) {
  if (
    Object.keys(patch).some(
      (key) => !['rule_id', 'allow_catalog_actions', 'typing_indicator'].includes(key),
    )
  )
    throw new Error('Campos de configuração inválidos.');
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

export function validateConfigPatch(patch: Record<string, unknown>, area: 'business' | 'channel') {
  if (area === 'business') return validateBusinessPatch(patch);
  return validateChannelPatch(patch);
}
