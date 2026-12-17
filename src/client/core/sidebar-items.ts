import {
  BUSINESS_PRESETS,
  PRESET_IDS,
  OFFER_PAGE_TABS,
  offerPageVocabulary,
  type PresetId,
} from '../../shared/business-presets';
import type { IconName } from '../../shared/icons';
import {
  GROWTH_ADDONS,
  GROWTH_ADDON_IDS,
  MAX_WORKSPACE_MENU_ITEMS,
  type GrowthAddonId,
} from '../../shared/vertical-contract';

export type SidebarZoneId = 'operation' | 'business' | 'tools' | 'footer';

export type SidebarItem = {
  tab: string;
  label: string;
  icon: IconName;
  zone: SidebarZoneId;
};

export type SidebarZone = {
  id: SidebarZoneId;
  items: readonly SidebarItem[];
};

export type WorkspaceMenuInput = {
  /** Modelo do negócio: a única fonte do menu. Sem ele, o menu fica vazio até o acesso chegar. */
  presetId: PresetId | null | undefined;
  nicheTemplate?: string | null;
  addons?: readonly GrowthAddonId[];
  /** Ferramentas de crescimento como o servidor as resolve para o acesso atual. */
  modules?: {
    crm?: boolean;
    followup?: boolean;
    tracking?: boolean;
  } | null;
  canManage: boolean;
  /** Só acompanha: vê o Início e o dia a dia, sem as telas de quem cuida do negócio. */
  viewOnly?: boolean;
};

type DailyTab = 'inicio' | 'agenda' | 'pedidos' | 'orcamentos' | 'crm' | 'conversas';

// A ordem é a mesma em todo negócio: Início, Conversas, o dia a dia do modelo, as ofertas, Equipe e
// Atendimento. Só muda o que o modelo tem. O Consultivo soma a Agenda para visitas e reuniões.
const PRESET_OPERATION: Record<PresetId, readonly DailyTab[]> = {
  agenda_services: ['agenda'],
  agenda_services_products: ['agenda'],
  orders_menu: ['pedidos'],
  orders_retail: ['pedidos'],
  link_sales: [],
  consultive_leads: ['crm', 'agenda'],
  quotes_services: ['orcamentos'],
};

const DAILY_ITEMS: Record<DailyTab, Omit<SidebarItem, 'zone'>> = {
  inicio: { tab: 'inicio', label: 'Início', icon: 'overview' },
  agenda: { tab: 'agenda', label: 'Agenda', icon: 'calendar' },
  pedidos: { tab: 'pedidos', label: 'Pedidos', icon: 'bag' },
  orcamentos: { tab: 'orcamentos', label: 'Orçamentos', icon: 'receipt' },
  crm: { tab: 'crm', label: 'Funil', icon: 'funnel' },
  conversas: { tab: 'conversas', label: 'Conversas', icon: 'chat' },
};

const GROWTH_ICONS: Record<GrowthAddonId, IconName> = {
  crm: 'funnel',
  followup: 'followup',
  tracking: 'chart',
};

function activeAddons(input: WorkspaceMenuInput): Set<GrowthAddonId> {
  const set = new Set<GrowthAddonId>(input.addons ?? []);
  for (const id of GROWTH_ADDON_IDS) if (input.modules?.[id]) set.add(id);
  return set;
}

/**
 * Monta o menu do negócio a partir do modelo, em 4 zonas: Dia a dia, Do negócio, Crescimento
 * (só ferramentas ligadas) e Rodapé. Dia a dia e Do negócio somam no máximo 8 itens.
 */
export function buildWorkspaceSidebarZones(input: WorkspaceMenuInput): readonly SidebarZone[] {
  if (!input.presetId) return [];
  const recipe = BUSINESS_PRESETS[input.presetId];
  const addons = activeAddons(input);
  const seen = new Set<string>();
  const zone = (id: SidebarZoneId, items: Omit<SidebarItem, 'zone'>[]): SidebarZone => ({
    id,
    items: items
      .filter((item) => !seen.has(item.tab) && seen.add(item.tab))
      .map((item) => ({ ...item, zone: id })),
  });

  // O Início abre o dia de quem cuida ou acompanha; quem atende entra direto nas Conversas.
  const daily: readonly DailyTab[] = [
    ...(input.canManage || input.viewOnly ? (['inicio'] as const) : []),
    'conversas',
    ...PRESET_OPERATION[input.presetId],
  ];
  const operation = zone(
    'operation',
    daily.map((tab) => DAILY_ITEMS[tab]),
  );

  const business: Omit<SidebarItem, 'zone'>[] = [];
  if (input.canManage) {
    // Cada página de oferta usa a palavra do nicho (Cardápio, Imóveis, Consultas…).
    for (const { page } of recipe.offerPages) {
      business.push({
        tab: OFFER_PAGE_TABS[page],
        label: offerPageVocabulary(input.presetId, page, input.nicheTemplate).label,
        icon: 'tag',
      });
    }
    business.push({ tab: 'pessoas', label: 'Equipe', icon: 'team' });
    business.push({ tab: 'atendimento', label: 'Atendimento', icon: 'power' });
  }
  const core = [operation, zone('business', business)];
  const coreSize = core.reduce((sum, entry) => sum + entry.items.length, 0);
  if (coreSize > MAX_WORKSPACE_MENU_ITEMS) {
    throw new Error(`Menu de ${input.presetId} passou de ${MAX_WORKSPACE_MENU_ITEMS} itens.`);
  }

  const tools = zone(
    'tools',
    GROWTH_ADDON_IDS.filter((id) => addons.has(id))
      .filter((id) => id === 'crm' || input.canManage)
      .map((id) => ({
        tab: GROWTH_ADDONS[id].tab,
        label: GROWTH_ADDONS[id].name,
        icon: GROWTH_ICONS[id],
      })),
  );

  const footer = zone(
    'footer',
    input.canManage
      ? [
          { tab: 'conexoes', label: 'Conexões', icon: 'link' },
          { tab: 'workspace-settings', label: 'Configurações', icon: 'settings' },
        ]
      : [],
  );

  return [...core, tools, footer].filter((entry) => entry.items.length > 0);
}

/** Todas as rotas que podem aparecer no menu de algum negócio (usada na conferência do suporte). */
export const allRegisteredSidebarTabs: readonly string[] = Array.from(
  new Set(
    PRESET_IDS.flatMap((presetId) =>
      buildWorkspaceSidebarZones({
        presetId,
        addons: [...GROWTH_ADDON_IDS],
        canManage: true,
      }).flatMap((entry) => entry.items.map((item) => item.tab)),
    ),
  ),
);
