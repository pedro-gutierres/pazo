import type { SupportedChannel } from './channels';

export const channelNames: Record<SupportedChannel,string> = { whatsapp:'WhatsApp', instagram:'Instagram' };
export const channelPages = { parametros:'funis', conexao:'settings' } as const;
export type ChannelPage = keyof typeof channelPages;

export function channelTab(channel: SupportedChannel, page: ChannelPage) {
  return page === 'parametros' ? 'funis/' + channel : channel + '-conexao';
}

export function conversationTab(channel: SupportedChannel) {
  return channel === 'instagram' ? 'conversas/instagram' : 'conversas';
}

export function simulationTab(channel: SupportedChannel) {
  return 'funis/' + channel + '/simular';
}

export function simulationRoute(tab: string): SupportedChannel | null {
  if (tab === simulationTab('whatsapp')) return 'whatsapp';
  if (tab === simulationTab('instagram')) return 'instagram';
  return null;
}

export function accountOverviewPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : '/home';
}

export function canonicalDashboardTab(tab: string) {
  switch (tab) {
    case 'painel':
    case 'attendance-base': return 'funis';
    case 'config':
    case 'whatsapp-parametros': return channelTab('whatsapp', 'parametros');
    case 'instagram-parametros': return channelTab('instagram', 'parametros');
    case 'painel/simular/whatsapp': return simulationTab('whatsapp');
    case 'painel/simular/instagram': return simulationTab('instagram');
    default: return tab;
  }
}
