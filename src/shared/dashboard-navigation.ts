import { defaultCatalogSection } from '../account/business-profile-contract';
import type { BotConfig } from './types';
import type { SupportedChannel } from '../channels/core/channels';

export const channelNames: Record<SupportedChannel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
};
export function connectionTab(channel: SupportedChannel) {
  return channel + '-conexao';
}

export function conversationTab(channel: SupportedChannel) {
  return channel === 'instagram' ? 'conversas/instagram' : 'conversas';
}

export function accountOverviewPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : '/home';
}

const retiredParameterTabs = new Set([
  'config',
  'whatsapp-parametros',
  'instagram-parametros',
  'funis/whatsapp',
  'funis/instagram',
  'regras/whatsapp',
  'regras/instagram',
]);

export function isRetiredParameterTab(tab: string) {
  return retiredParameterTabs.has(tab);
}

export function canonicalDashboardTab(tab: string, profile?: Pick<BotConfig, 'offerings'> | null) {
  switch (tab) {
    case 'offers':
      return defaultCatalogSection(profile) === 'service'
        ? 'catalogo/servicos'
        : 'catalogo/produtos';
    case 'painel':
    case 'attendance-base':
    case 'funis':
      return 'regras';
    case 'atendimento-ia':
      return 'ativacao';
    default:
      return tab;
  }
}
