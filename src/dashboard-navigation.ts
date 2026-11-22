import type { SupportedChannel } from './channels';

export const channelNames: Record<SupportedChannel,string> = { whatsapp:'WhatsApp', instagram:'Instagram' };
export function connectionTab(channel: SupportedChannel) {
  return channel + '-conexao';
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

const retiredParameterTabs = new Set(['config', 'whatsapp-parametros', 'instagram-parametros', 'funis/whatsapp', 'funis/instagram']);

export function isRetiredParameterTab(tab: string) {
  return retiredParameterTabs.has(tab);
}

export function canonicalDashboardTab(tab: string) {
  switch (tab) {
    case 'painel':
    case 'attendance-base': return 'funis';
    case 'painel/simular/whatsapp': return simulationTab('whatsapp');
    case 'painel/simular/instagram': return simulationTab('instagram');
    default: return tab;
  }
}
