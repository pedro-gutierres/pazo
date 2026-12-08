import type { VerticalId } from './vertical-contract';

// Modelos de negócio (presets). Existem só no backend e no código do painel: o dono nunca vê nem
// escolhe um modelo. O modelo é a única fonte da estrutura do negócio (motor principal, motores
// somados e páginas de oferta) e fica travado depois da criação. Módulo puro: roda no Worker e
// no painel.

/** Todos os modelos que a escolha conhece, inclusive os que ainda não podem ser criados. */
export const PRESET_IDS = [
  'agenda_services',
  'agenda_services_products',
  'orders_menu',
  'orders_retail',
  'link_sales',
  'consultive_leads',
  'quotes_services',
] as const;
export type PresetId = (typeof PRESET_IDS)[number];

/** Modelos com motor pronto. `tenants.preset_id` só aceita estes. */
export const CREATABLE_PRESET_IDS = [
  'agenda_services',
  'agenda_services_products',
  'orders_menu',
  'orders_retail',
  'link_sales',
  'consultive_leads',
] as const satisfies readonly PresetId[];
export type CreatablePresetId = (typeof CREATABLE_PRESET_IDS)[number];

export const OFFER_PAGES = ['services', 'products', 'menu'] as const;
export type OfferPage = (typeof OFFER_PAGES)[number];

export interface PresetOfferPage {
  page: OfferPage;
  /** Vertical dona dos detalhes dos itens desta página (`catalog_items.vertical`). */
  vertical: VerticalId;
}

export interface BusinessPresetRecipe {
  id: CreatablePresetId;
  /** Motor principal: dono das telas de operação e das ferramentas principais da IA. */
  vertical: VerticalId;
  /** Motores somados pela composição (ex.: venda de produtos junto da Agenda). */
  secondaryVerticals: readonly VerticalId[];
  offerPages: readonly PresetOfferPage[];
  /** Vocabulários (`niche_template`) permitidos neste modelo. */
  nicheTemplates: readonly string[];
}

const AGENDA_NICHES = [
  'salon',
  'barbershop',
  'health_clinic',
  'aesthetics',
  'personal_trainer',
] as const;

export const BUSINESS_PRESETS: Record<CreatablePresetId, BusinessPresetRecipe> = {
  agenda_services: {
    id: 'agenda_services',
    vertical: 'agenda',
    secondaryVerticals: [],
    offerPages: [{ page: 'services', vertical: 'agenda' }],
    nicheTemplates: AGENDA_NICHES,
  },
  agenda_services_products: {
    id: 'agenda_services_products',
    vertical: 'agenda',
    secondaryVerticals: ['store'],
    offerPages: [
      { page: 'services', vertical: 'agenda' },
      { page: 'products', vertical: 'store' },
    ],
    nicheTemplates: AGENDA_NICHES,
  },
  orders_menu: {
    id: 'orders_menu',
    vertical: 'orders',
    secondaryVerticals: [],
    offerPages: [{ page: 'menu', vertical: 'orders' }],
    nicheTemplates: [
      'pizzeria',
      'burger_shop',
      'lunchbox',
      'acai_shop',
      'japanese_food',
      'bakery_confections',
    ],
  },
  orders_retail: {
    id: 'orders_retail',
    vertical: 'orders',
    secondaryVerticals: [],
    offerPages: [{ page: 'products', vertical: 'orders' }],
    nicheTemplates: ['neighborhood_store'],
  },
  link_sales: {
    id: 'link_sales',
    vertical: 'store',
    secondaryVerticals: [],
    offerPages: [{ page: 'products', vertical: 'store' }],
    nicheTemplates: [
      'infoproduct',
      'online_store',
      'clothing_store',
      'cosmetics_store',
      'electronics_store',
    ],
  },
  consultive_leads: {
    id: 'consultive_leads',
    vertical: 'consultive',
    // Decisão do titular (07/12/2026): o Consultivo qualifica e já marca a visita ou reunião.
    secondaryVerticals: ['agenda'],
    offerPages: [{ page: 'services', vertical: 'agenda' }],
    nicheTemplates: ['real_estate', 'law_firm', 'accounting', 'consulting'],
  },
};

export function isPresetId(value: unknown): value is PresetId {
  return typeof value === 'string' && (PRESET_IDS as readonly string[]).includes(value);
}

export function isCreatablePresetId(value: unknown): value is CreatablePresetId {
  return typeof value === 'string' && (CREATABLE_PRESET_IDS as readonly string[]).includes(value);
}

export function getBusinessPreset(id: CreatablePresetId): BusinessPresetRecipe {
  return BUSINESS_PRESETS[id];
}

/** Motor principal seguido dos motores somados, sem repetição. */
export function presetVerticals(id: CreatablePresetId): readonly VerticalId[] {
  const recipe = BUSINESS_PRESETS[id];
  return [...new Set([recipe.vertical, ...recipe.secondaryVerticals])];
}

export function presetSecondaryVerticals(id: CreatablePresetId): readonly VerticalId[] {
  return BUSINESS_PRESETS[id].secondaryVerticals;
}

/** Verticais que podem gravar itens no catálogo deste negócio. */
export function presetCatalogVerticals(id: CreatablePresetId): readonly VerticalId[] {
  return [...new Set(BUSINESS_PRESETS[id].offerPages.map((page) => page.vertical))];
}

export function presetHasPage(id: CreatablePresetId, page: OfferPage): boolean {
  return BUSINESS_PRESETS[id].offerPages.some((entry) => entry.page === page);
}

export function presetAllowsNiche(id: CreatablePresetId, niche: string | null): boolean {
  return niche === null || BUSINESS_PRESETS[id].nicheTemplates.includes(niche);
}

/**
 * Expressão SQL que projeta a vertical principal a partir de `preset_id`. É a mesma expressão da
 * coluna gerada `tenants.vertical` em `migrations/0001_schema.sql`; um teste confere as duas.
 */
export function presetVerticalSql(column: string): string {
  const branches = CREATABLE_PRESET_IDS.map(
    (id) => `WHEN '${id}' THEN '${BUSINESS_PRESETS[id].vertical}'`,
  ).join(' ');
  return `CASE ${column} ${branches} END`;
}

const DEFAULT_PRESET_BY_VERTICAL: Record<VerticalId, CreatablePresetId> = {
  agenda: 'agenda_services',
  orders: 'orders_menu',
  store: 'link_sales',
  consultive: 'consultive_leads',
};

/** Modelo de um vocabulário: o que o permite, ou o modelo padrão da vertical. */
export function presetForNiche(vertical: VerticalId, niche: string | null): CreatablePresetId {
  if (niche) {
    const match = CREATABLE_PRESET_IDS.find(
      (id) =>
        BUSINESS_PRESETS[id].vertical === vertical &&
        BUSINESS_PRESETS[id].nicheTemplates.includes(niche),
    );
    if (match) return match;
  }
  return DEFAULT_PRESET_BY_VERTICAL[vertical];
}

/** Modelos que somam esta vertical como motor secundário. */
export function presetsWithSecondary(vertical: VerticalId): readonly CreatablePresetId[] {
  return CREATABLE_PRESET_IDS.filter((id) =>
    BUSINESS_PRESETS[id].secondaryVerticals.includes(vertical),
  );
}

/** Motores ativos do negócio: os do modelo, ou só a vertical quando o modelo não veio junto. */
export function businessVerticals(business: {
  preset_id?: string | null;
  vertical?: string | null;
}): readonly VerticalId[] {
  if (isCreatablePresetId(business.preset_id)) return presetVerticals(business.preset_id);
  const vertical = CREATABLE_PRESET_IDS.map((id) => BUSINESS_PRESETS[id].vertical).find(
    (id) => id === business.vertical,
  );
  return [vertical ?? 'agenda'];
}

/** Modelos que têm esta vertical como motor, principal ou somado. */
export function presetsWithVertical(vertical: VerticalId): readonly CreatablePresetId[] {
  return CREATABLE_PRESET_IDS.filter((id) => presetVerticals(id).includes(vertical));
}

/** Condição SQL: o negócio tem esta vertical como motor, principal ou somado. */
export function presetHasVerticalSql(presetColumn: string, vertical: VerticalId): string {
  return `${presetColumn} IN (${presetsWithVertical(vertical)
    .map((id) => `'${id}'`)
    .join(',')})`;
}
