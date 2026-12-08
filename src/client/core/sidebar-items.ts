import {
  BUSINESS_PRESETS,
  CREATABLE_PRESET_IDS,
  type CreatablePresetId,
  type OfferPage,
} from '../../shared/business-presets';
import type { IconName } from '../../shared/icons';
import {
  GROWTH_ADDONS,
  GROWTH_ADDON_IDS,
  MAX_WORKSPACE_MENU_ITEMS,
  resolveVerticalVocabulary,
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
  presetId: CreatablePresetId | null | undefined;
  nicheTemplate?: string | null;
  addons?: readonly GrowthAddonId[];
  /** Ferramentas de crescimento como o servidor as resolve para o acesso atual. */
  modules?: {
    crm?: boolean;
    followup?: boolean;
    tracking?: boolean;
  } | null;
  isTeam: boolean;
  canManage: boolean;
};

type DailyTab = 'agenda' | 'pedidos' | 'crm' | 'conversas';

interface PresetMenu {
  /** Dia a dia: o que o dono abre toda hora, na ordem do modelo. */
  daily: readonly DailyTab[];
  /** Crescimento: ferramentas na ordem do modelo (só aparecem se ligadas). */
  growth: readonly GrowthAddonId[];
  /** `Equipe` só aparece quando o dono já trabalha com alguém. */
  teamOnly?: boolean;
}

// Menu de cada modelo (contrato em ~/Documents/pazo-nichos/marco-3-5-presets-e-ux.md, seção 5.2).
// O Consultivo soma a Agenda para marcar visitas e reuniões (decisão do titular em 07/12/2026).
const PRESET_MENUS: Record<CreatablePresetId, PresetMenu> = {
  agenda_services: {
    daily: ['agenda', 'conversas'],
    growth: ['followup', 'crm', 'tracking'],
  },
  agenda_services_products: {
    daily: ['agenda', 'conversas'],
    growth: ['followup', 'crm', 'tracking'],
  },
  orders_menu: { daily: ['pedidos', 'conversas'], growth: ['followup', 'tracking'] },
  orders_retail: { daily: ['pedidos', 'conversas'], growth: ['followup', 'tracking'] },
  link_sales: { daily: ['conversas'], growth: ['crm', 'followup', 'tracking'], teamOnly: true },
  consultive_leads: { daily: ['crm', 'agenda', 'conversas'], growth: ['followup', 'tracking'] },
};

const DAILY_ITEMS: Record<DailyTab, Omit<SidebarItem, 'zone'>> = {
  agenda: { tab: 'agenda', label: 'Agenda', icon: 'calendar' },
  pedidos: { tab: 'pedidos', label: 'Pedidos', icon: 'bag' },
  crm: { tab: 'crm', label: 'Funil', icon: 'funnel' },
  conversas: { tab: 'conversas', label: 'Conversas', icon: 'chat' },
};

const OFFER_ITEMS: Record<OfferPage, Omit<SidebarItem, 'zone'>> = {
  services: { tab: 'catalogo/servicos', label: 'Serviços', icon: 'tag' },
  products: { tab: 'catalogo/produtos', label: 'Produtos', icon: 'tag' },
  menu: { tab: 'catalogo/produtos', label: 'Cardápio', icon: 'tag' },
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
  const menu = PRESET_MENUS[input.presetId];
  const addons = activeAddons(input);
  const seen = new Set<string>();
  const zone = (id: SidebarZoneId, items: Omit<SidebarItem, 'zone'>[]): SidebarZone => ({
    id,
    items: items
      .filter((item) => !seen.has(item.tab) && seen.add(item.tab))
      .map((item) => ({ ...item, zone: id })),
  });

  const operation = zone(
    'operation',
    menu.daily.map((tab) => DAILY_ITEMS[tab]),
  );

  const business: Omit<SidebarItem, 'zone'>[] = [];
  if (input.canManage) {
    // Com uma página de oferta só, ela usa a palavra do nicho (Cardápio, Imóveis, Consultas…).
    const single = recipe.offerPages.length === 1;
    const vocabulary = resolveVerticalVocabulary(recipe.vertical, input.nicheTemplate ?? null);
    for (const { page } of recipe.offerPages) {
      const item = OFFER_ITEMS[page];
      business.push(single ? { ...item, label: vocabulary.catalogLabel } : item);
    }
    if (!menu.teamOnly || input.isTeam) {
      business.push({ tab: 'pessoas', label: 'Equipe', icon: 'team' });
    }
    business.push({ tab: 'atendimento', label: 'Atendimento', icon: 'power' });
  }
  const core = [operation, zone('business', business)];
  const coreSize = core.reduce((sum, entry) => sum + entry.items.length, 0);
  if (coreSize > MAX_WORKSPACE_MENU_ITEMS) {
    throw new Error(`Menu de ${input.presetId} passou de ${MAX_WORKSPACE_MENU_ITEMS} itens.`);
  }

  const tools = zone(
    'tools',
    menu.growth
      .filter((id) => addons.has(id))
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
    CREATABLE_PRESET_IDS.flatMap((presetId) =>
      buildWorkspaceSidebarZones({
        presetId,
        addons: [...GROWTH_ADDON_IDS],
        isTeam: true,
        canManage: true,
      }).flatMap((entry) => entry.items.map((item) => item.tab)),
    ),
  ),
);
