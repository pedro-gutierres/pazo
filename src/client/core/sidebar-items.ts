import type { IconName } from '../../shared/icons';

export type SidebarItem = { tab: string; label: string; icon: IconName };

export const sidebarSections: readonly (readonly SidebarItem[])[] = [
  [
    { tab: 'conversas', label: 'Conversas', icon: 'chat' },
    { tab: 'crm', label: 'Funil', icon: 'funnel' },
    { tab: 'agenda', label: 'Agenda', icon: 'calendar' },
    { tab: 'followup', label: 'Follow-up', icon: 'followup' },
  ],
  [
    { tab: 'regras', label: 'Regras', icon: 'rules' },
    { tab: 'ativacao', label: 'Ativação', icon: 'power' },
    { tab: 'offers', label: 'Catálogo', icon: 'tag' },
  ],
  [
    { tab: 'whatsapp-conexao', label: 'WhatsApp', icon: 'whatsapp' },
    { tab: 'instagram-conexao', label: 'Instagram', icon: 'instagram' },
    { tab: 'tracking', label: 'Tráfego & Integrações', icon: 'chart' },
    { tab: 'workspace-settings', label: 'Configurações', icon: 'settings' },
  ],
];
