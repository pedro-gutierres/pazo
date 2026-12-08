import type { BotConfig, SupportedChannel } from './types';

export const channelNames: Record<SupportedChannel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
};
export function connectionTab(channel: SupportedChannel) {
  return 'conexoes/' + channel;
}

export function conversationTab(channel: SupportedChannel) {
  return channel === 'instagram' ? 'conversas/instagram' : 'conversas';
}

export function accountOverviewPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : '/home';
}

/** Endereço das perguntas de criação de um negócio novo. */
export function businessCreationPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/novo-negocio` : '/home';
}

export function isBusinessCreationPath(pathname: string) {
  return /^\/[^/]+\/novo-negocio\/?$/.test(pathname);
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
    case 'offers': {
      const offerings = profile?.offerings ?? [];
      const hasServices =
        offerings.includes('in_person_services') || offerings.includes('online_services');
      const hasProducts =
        offerings.includes('physical_products') || offerings.includes('digital_products');
      return hasServices && !hasProducts ? 'catalogo/servicos' : 'catalogo/produtos';
    }
    case 'painel':
    case 'attendance-base':
    case 'funis':
    case 'atendimento-ia':
    case 'regras':
    case 'ativacao':
      return 'atendimento';
    case 'settings':
    case 'whatsapp-conexao':
      return 'conexoes/whatsapp';
    case 'instagram-conexao':
      return 'conexoes/instagram';
    case 'agenda/profissionais':
      return 'pessoas';
    default:
      return tab;
  }
}
