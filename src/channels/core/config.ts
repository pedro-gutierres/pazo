import { validateBusinessPatch } from '../../account';
import type { ChannelAccountSettings } from '../../shared/types';

export function accountChannelConfig(
  settings: Record<number, ChannelAccountSettings> | undefined,
  channelAccountId: number,
): ChannelAccountSettings {
  return (
    settings?.[channelAccountId] ?? {
      channelAccountId,
      typing_indicator: false,
      revision: null,
    }
  );
}

export function validateChannelPatch(patch: Record<string, unknown>) {
  if (
    Object.keys(patch).some(
      (key) => !['channelAccountId', 'expectedRevision', 'typing_indicator'].includes(key),
    )
  )
    throw new Error('Campos de configuração inválidos.');
  if (typeof patch.typing_indicator !== 'boolean')
    throw new Error('Informe se o WhatsApp deve mostrar o indicador de digitação.');
}

export function validateConfigPatch(patch: Record<string, unknown>, area: 'business' | 'channel') {
  if (area === 'business') return validateBusinessPatch(patch);
  return validateChannelPatch(patch);
}
