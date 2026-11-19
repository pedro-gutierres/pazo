export type SupportedChannel = 'whatsapp' | 'instagram';

export function isSupportedChannel(value: string): value is SupportedChannel {
  return value === 'whatsapp' || value === 'instagram';
}
