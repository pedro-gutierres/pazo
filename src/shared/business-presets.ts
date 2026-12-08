import { resolveVerticalVocabulary, type VerticalId } from './vertical-contract';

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

/** Endereço de cada página de oferta no painel (`#servicos`, `#produtos`, `#cardapio`). */
export const OFFER_PAGE_TABS: Record<OfferPage, string> = {
  services: 'servicos',
  products: 'produtos',
  menu: 'cardapio',
};

export interface PresetOfferPage {
  page: OfferPage;
  /** Vertical dona dos detalhes dos itens desta página (`catalog_items.vertical`). */
  vertical: VerticalId;
  /** Todo produto da página fecha pelo link de compra: sem link, fica fora do atendimento. */
  requiresCheckoutLink?: boolean;
}

/** Formulário de cada página: quem é dono do item decide os campos dele. */
export type OfferForm = 'service' | 'product' | 'order_item';

const OFFER_FORMS: Record<VerticalId, OfferForm> = {
  agenda: 'service',
  consultive: 'service',
  store: 'product',
  orders: 'order_item',
};

/** Tipos de item (`catalog_items.kind`) que cada formulário grava. */
export const OFFER_FORM_KINDS: Record<OfferForm, readonly ('service' | 'physical' | 'digital')[]> =
  {
    service: ['service'],
    product: ['physical', 'digital'],
    order_item: ['physical'],
  };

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
    offerPages: [{ page: 'products', vertical: 'store', requiresCheckoutLink: true }],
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

export function isOfferPage(value: unknown): value is OfferPage {
  return typeof value === 'string' && (OFFER_PAGES as readonly string[]).includes(value);
}

export function presetOfferPage(
  id: CreatablePresetId | null | undefined,
  page: OfferPage,
): PresetOfferPage | undefined {
  return id ? BUSINESS_PRESETS[id].offerPages.find((entry) => entry.page === page) : undefined;
}

export function offerPageForm(page: PresetOfferPage): OfferForm {
  return OFFER_FORMS[page.vertical];
}

/**
 * Página de oferta de um item do catálogo neste modelo. Sai da vertical dona e do tipo do item:
 * cada página só mostra o que é dela, e um item fora das páginas do modelo não aparece em
 * nenhuma.
 */
export function catalogItemPage(
  id: CreatablePresetId | null | undefined,
  item: { vertical?: VerticalId | null; kind?: string | null },
): OfferPage | undefined {
  if (!id) return undefined;
  const kind = item.kind || 'service';
  return BUSINESS_PRESETS[id].offerPages.find(
    (entry) =>
      entry.vertical === item.vertical &&
      (OFFER_FORM_KINDS[offerPageForm(entry)] as readonly string[]).includes(kind),
  )?.page;
}

export interface OfferPageVocabulary {
  label: string;
  singular: string;
  plural: string;
}

/**
 * Palavras de uma página de oferta. Com uma página só, ela usa a palavra do nicho (Cardápio,
 * Imóveis, Consultas…); com duas, cada uma usa a palavra da vertical dona dela.
 */
export function offerPageVocabulary(
  id: CreatablePresetId,
  page: OfferPage,
  nicheTemplate?: string | null,
): OfferPageVocabulary {
  const recipe = BUSINESS_PRESETS[id];
  const entry = recipe.offerPages.find((candidate) => candidate.page === page);
  const vertical = recipe.offerPages.length === 1 || !entry ? recipe.vertical : entry.vertical;
  const vocabulary = resolveVerticalVocabulary(vertical, nicheTemplate ?? null);
  return {
    label: vocabulary.catalogLabel,
    singular: vocabulary.catalogItemSingular,
    plural: vocabulary.catalogItemPlural,
  };
}

/** Primeira página de oferta do modelo (o atalho "ofertas" leva até ela). */
export function firstOfferTab(id: CreatablePresetId | null | undefined): string | undefined {
  const page = id ? BUSINESS_PRESETS[id].offerPages[0]?.page : undefined;
  return page ? OFFER_PAGE_TABS[page] : undefined;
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
