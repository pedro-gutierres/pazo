import { AppError } from '../../shared/errors';
import type { SupportedChannel } from '../../shared/types';

export interface ChannelCapabilities {
  readonly channel: SupportedChannel;
  readonly label: string;
  readonly webhookPaths: readonly string[];
  readonly supportsTemplatesOutside24h: boolean;
  readonly supportsFollowupCadence: boolean;
  readonly supportsContactDirectory: boolean;
  readonly supportsVoiceOutbound: boolean;
  /** Só funciona com a chave da própria conta; sem ela, a conexão não vale. */
  readonly requiresAccountToken: boolean;
  /** A conta aparece pelo @ dela, não pelo número. */
  readonly labeledByUsername: boolean;
  /** O painel busca as mensagens mais antigas aos poucos. */
  readonly pagesMessageHistory: boolean;
}

const registry: Record<SupportedChannel, ChannelCapabilities> = {
  whatsapp: {
    channel: 'whatsapp',
    label: 'WhatsApp',
    webhookPaths: ['/webhook/whatsapp', '/webhook'],
    supportsTemplatesOutside24h: true,
    supportsFollowupCadence: true,
    supportsContactDirectory: true,
    supportsVoiceOutbound: true,
    requiresAccountToken: false,
    labeledByUsername: false,
    pagesMessageHistory: true,
  },
  instagram: {
    channel: 'instagram',
    label: 'Instagram',
    webhookPaths: ['/webhook/instagram'],
    supportsTemplatesOutside24h: false,
    supportsFollowupCadence: false,
    supportsContactDirectory: false,
    supportsVoiceOutbound: false,
    requiresAccountToken: true,
    labeledByUsername: true,
    pagesMessageHistory: false,
  },
};

export function isSupportedChannel(value: unknown): value is SupportedChannel {
  return typeof value === 'string' && Object.hasOwn(registry, value);
}

export function parseRequiredChannel(value: unknown): SupportedChannel {
  if (!isSupportedChannel(value)) throw new AppError(400, 'INVALID_CHANNEL', 'Canal inválido.');
  return value;
}

export function channelCapabilities(channel: SupportedChannel): ChannelCapabilities {
  return registry[parseRequiredChannel(channel)];
}
