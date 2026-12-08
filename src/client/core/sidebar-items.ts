import { businessVerticals, type CreatablePresetId } from '../../shared/business-presets';
import type { IconName } from '../../shared/icons';
import {
  GROWTH_ADDONS,
  GROWTH_ADDON_IDS,
  MAX_WORKSPACE_MENU_ITEMS,
  VERTICAL_IDS,
  getClientVertical,
  resolveVerticalVocabulary,
  type GrowthAddonId,
  type VerticalId,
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
  vertical: VerticalId;
  /** Modelo do negócio: soma as telas de operação dos motores secundários. */
  presetId?: CreatablePresetId;
  nicheTemplate?: string | null;
  addons?: readonly GrowthAddonId[];
  /** Fallback quando o payload ainda carrega flags booleanas derivadas no servidor. */
  modules?: {
    agenda?: boolean;
    crm?: boolean;
    followup?: boolean;
    tracking?: boolean;
  } | null;
  isTeam: boolean;
  canManage: boolean;
};

const CONTRACT_ICON_MAP: Record<string, IconName> = {
  calendar: 'calendar',
  bag: 'bag',
  message: 'chat',
  kanban: 'funnel',
  briefcase: 'tag',
  package: 'tag',
  users: 'team',
  sparkles: 'power',
  repeat: 'followup',
  radar: 'chart',
};

function iconFor(contractIcon: string): IconName {
  return CONTRACT_ICON_MAP[contractIcon] ?? 'tag';
}

function activeAddonSet(input: WorkspaceMenuInput): Set<GrowthAddonId> {
  const set = new Set<GrowthAddonId>(input.addons ?? []);
  if (input.modules) {
    if (input.modules.crm) set.add('crm');
    if (input.modules.followup) set.add('followup');
    if (input.modules.tracking) set.add('tracking');
  }
  return set;
}

/**
 * Monta o menu do negócio em 4 zonas a partir do registro de verticais (contrato 4.2):
 * 1. Operação · 2. Seu negócio · 3. Ferramentas (só ligadas) · 4. Rodapé fixo.
 */
export function buildWorkspaceSidebarZones(input: WorkspaceMenuInput): readonly SidebarZone[] {
  const definition = getClientVertical(input.vertical);
  const vocabulary = resolveVerticalVocabulary(input.vertical, input.nicheTemplate);
  const addons = activeAddonSet(input);
  const seenTabs = new Set<string>();

  const pushUnique = (list: SidebarItem[], item: SidebarItem) => {
    if (seenTabs.has(item.tab)) return;
    seenTabs.add(item.tab);
    list.push(item);
  };

  // Zona 1: Operação (tela principal da vertical + conversas + operação de complementos verticais)
  const operation: SidebarItem[] = [];
  for (const entry of definition.menu) {
    if (entry.zone !== 'operation') continue;
    // Para Consultivo, Funil é a tela principal; se CRM foi explicitamente desligado, não exibe.
    if (entry.tab === 'crm' && input.modules && input.modules.crm === false && !addons.has('crm')) {
      continue;
    }
    pushUnique(operation, {
      tab: entry.tab,
      label: entry.label,
      icon: iconFor(entry.icon),
      zone: 'operation',
    });
  }
  const secondary = businessVerticals({ preset_id: input.presetId, vertical: input.vertical });
  for (const addon of secondary) {
    if (addon === input.vertical) continue;
    const addonDef = getClientVertical(addon);
    const primaryOp = addonDef.menu.find(
      (entry) => entry.zone === 'operation' && entry.tab !== 'conversas',
    );
    if (primaryOp) {
      pushUnique(operation, {
        tab: primaryOp.tab,
        label: primaryOp.label,
        icon: iconFor(primaryOp.icon),
        zone: 'operation',
      });
    }
  }

  // Zona 2: Seu negócio (catálogo com vocabulário do nicho, equipe se houver, atendimento da IA)
  const business: SidebarItem[] = [];
  if (input.canManage) {
    for (const entry of definition.menu) {
      if (entry.zone !== 'business') continue;
      if (entry.requiresTeam && !input.isTeam) continue;
      if (entry.id === 'catalogo') {
        pushUnique(business, {
          tab: entry.tab,
          label: vocabulary.catalogLabel,
          icon: iconFor(entry.icon),
          zone: 'business',
        });
      } else if (entry.id === 'equipe') {
        pushUnique(business, {
          tab: 'pessoas',
          label: 'Equipe',
          icon: 'team',
          zone: 'business',
        });
      } else if (entry.id === 'atendimento') {
        pushUnique(business, {
          tab: 'atendimento',
          label: 'Atendimento',
          icon: 'power',
          zone: 'business',
        });
      } else {
        pushUnique(business, {
          tab: entry.tab,
          label: entry.label,
          icon: iconFor(entry.icon),
          zone: 'business',
        });
      }
    }
  }

  // Zona 3: Ferramentas ligadas (exceto o que já apareceu em Operação)
  const tools: SidebarItem[] = [];
  for (const addonId of GROWTH_ADDON_IDS) {
    if (!addons.has(addonId)) continue;
    if ((addonId === 'followup' || addonId === 'tracking') && !input.canManage) continue;
    const addon = GROWTH_ADDONS[addonId];
    pushUnique(tools, {
      tab: addon.tab,
      label: addon.name,
      icon: iconFor(addon.icon),
      zone: 'tools',
    });
  }

  // Zona 4: Rodapé fixo (Conexões e Configurações)
  const footer: SidebarItem[] = [];
  if (input.canManage) {
    pushUnique(footer, {
      tab: 'conexoes',
      label: 'Conexões',
      icon: 'link',
      zone: 'footer',
    });
    pushUnique(footer, {
      tab: 'workspace-settings',
      label: 'Configurações',
      icon: 'settings',
      zone: 'footer',
    });
  }

  const zones: SidebarZone[] = [
    { id: 'operation', items: operation },
    { id: 'business', items: business },
    { id: 'tools', items: tools },
    { id: 'footer', items: footer },
  ];

  // Garante o teto do contrato (máximo de 8 itens no menu de um negócio).
  let total = zones.reduce((sum, zone) => sum + zone.items.length, 0);
  if (total > MAX_WORKSPACE_MENU_ITEMS) {
    const trimmedTools = [...tools];
    while (total > MAX_WORKSPACE_MENU_ITEMS && trimmedTools.length > 0) {
      trimmedTools.pop();
      total--;
    }
    zones[2] = { id: 'tools', items: trimmedTools };
  }

  return zones.filter((zone) => zone.items.length > 0);
}

/** Lista completa de rotas que podem aparecer no menu lateral (usada na conferência do suporte). */
export const allRegisteredSidebarTabs: readonly string[] = Array.from(
  new Set([
    ...VERTICAL_IDS.flatMap((vertical) =>
      buildWorkspaceSidebarZones({
        vertical,
        addons: [...GROWTH_ADDON_IDS],
        isTeam: true,
        canManage: true,
      }).flatMap((zone) => zone.items.map((item) => item.tab)),
    ),
    ...GROWTH_ADDON_IDS.map((id) => GROWTH_ADDONS[id].tab),
    'conexoes',
    'workspace-settings',
  ]),
);

/** Seções padrão (usadas apenas como fallback visual antes da carga da sessão). */
export const sidebarSections: readonly (readonly SidebarItem[])[] = buildWorkspaceSidebarZones({
  vertical: 'agenda',
  addons: [],
  isTeam: false,
  canManage: false,
}).map((zone) => zone.items);
