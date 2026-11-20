import type { SupportedChannel } from './channels';

export const channelNames: Record<SupportedChannel,string> = { whatsapp:'WhatsApp', instagram:'Instagram' };
export const channelPages = { conversas:'chat', parametros:'config', conexao:'settings' } as const;
export type ChannelPage = keyof typeof channelPages;

export function channelTab(channel: SupportedChannel, page: ChannelPage) {
  return `${channel}-${page}`;
}

export function accountOverviewPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : '/home';
}
