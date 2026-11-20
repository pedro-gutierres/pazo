import type { SupportedChannel } from './channels';

export const channelNames: Record<SupportedChannel,string> = { whatsapp:'WhatsApp', instagram:'Instagram' };
export const channelPages = { parametros:'config', conexao:'settings' } as const;
export type ChannelPage = keyof typeof channelPages;

export function channelTab(channel: SupportedChannel, page: ChannelPage) {
  return `${channel}-${page}`;
}

export function conversationTab(channel: SupportedChannel) {
  return channel === 'instagram' ? 'conversas/instagram' : 'conversas';
}

export function simulationTab(channel: SupportedChannel) {
  return 'painel/simular/' + channel;
}

export function simulationRoute(tab: string): SupportedChannel | null {
  if (tab === simulationTab('whatsapp')) return 'whatsapp';
  if (tab === simulationTab('instagram')) return 'instagram';
  return null;
}

export function accountOverviewPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : '/home';
}
