import type { SupportedChannel } from './channels';

export const channelNames: Record<SupportedChannel,string> = { whatsapp:'WhatsApp', instagram:'Instagram' };
export const channelPages = { conversas:'chat', parametros:'config', conexao:'settings' } as const;
export type ChannelPage = keyof typeof channelPages;

export function channelTab(channel: SupportedChannel, page: ChannelPage) {
  return `${channel}-${page}`;
}

export function towerPath(userSlug: string, workspaceSlug = '', period = '') {
  const path = `/${encodeURIComponent(userSlug)}/home/torre-de-controle`;
  const query = new URLSearchParams();
  if (workspaceSlug) query.set('negocio',workspaceSlug);
  if (period && period !== '30d') query.set('periodo',period);
  return query.size ? path + '?' + query.toString() : path;
}
