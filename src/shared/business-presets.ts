import {
  resolveNicheTemplate,
  resolveVerticalVocabulary,
  type VerticalId,
} from './vertical-contract';

// Modelos de negócio (presets). Existem só no backend e no código do painel: o dono nunca vê nem
// escolhe um modelo. O modelo é a única fonte da estrutura do negócio (motor principal, motores
// somados e páginas de oferta) e fica travado depois da criação. Módulo puro: roda no Worker e
// no painel.

/** Os modelos de negócio. `tenants.preset_id` só aceita estes. */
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

export const OFFER_PAGES = ['services', 'products', 'menu'] as const;
export type OfferPage = (typeof OFFER_PAGES)[number];

/** Endereço de cada página de oferta no painel (`/servicos`, `/produtos`, `/cardapio`). */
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
export type OfferForm = 'service' | 'product' | 'order_item' | 'quote_service';

const OFFER_FORMS: Record<VerticalId, OfferForm> = {
  agenda: 'service',
  consultive: 'service',
  store: 'product',
  orders: 'order_item',
  quotes: 'quote_service',
};

/** Tipos de item (`catalog_items.kind`) que cada formulário grava. */
export const OFFER_FORM_KINDS: Record<OfferForm, readonly ('service' | 'physical' | 'digital')[]> =
  {
    service: ['service'],
    product: ['physical', 'digital'],
    order_item: ['physical'],
    quote_service: ['service'],
  };

/**
 * Passos da jornada do Início até a IA atender. `offers` vale para todas as páginas de oferta do
 * modelo; `connect` é o último passo (canal conectado e IA ligada).
 */
export const HOME_STEP_IDS = [
  'hours',
  'offers',
  'delivery_pix',
  'qualification',
  'deposit_pix',
  'test',
  'connect',
] as const;
export type HomeStepId = (typeof HOME_STEP_IDS)[number];

/** O gráfico grande do Início: o dia do negócio, do jeito que ele trabalha. */
export const HOME_DAY_IDS = [
  'agenda',
  'orders_hours',
  'orders_week',
  'link_week',
  'quotes',
  'funnel',
] as const;
export type HomeDayId = (typeof HOME_DAY_IDS)[number];

/** Quem vale chamar no Início: a oportunidade de cada nicho. */
export const HOME_OPPORTUNITY_IDS = [
  'returns',
  'lapsed_visits',
  'lapsed_orders',
  'unsold',
  'stalled_quotes',
  'cooling',
] as const;
export type HomeOpportunityId = (typeof HOME_OPPORTUNITY_IDS)[number];

/** Gráficos pequenos do Início. O do que a IA fechou entra em todo negócio. */
export const HOME_CHART_IDS = [
  'upcoming',
  'returns_booked',
  'no_shows',
  'top_items_today',
  'top_items_week',
  'sales_week',
  'new_contacts',
  'contact_to_sale',
  'contact_sources',
  'quotes_approved',
  'quotes_services',
  'ai_results',
  'ai_conversations',
] as const;
export type HomeChartId = (typeof HOME_CHART_IDS)[number];

/** O que o Início mostra. Para mudar o de um nicho, troque as peças no pacote dele. */
export interface HomePieces {
  day: HomeDayId;
  charts: readonly HomeChartId[];
  opportunity: HomeOpportunityId;
  /** Como o nicho chama um horário marcado; sem isto, "horário". */
  appointment?: { one: string; many: string; feminine: boolean };
  /** Conversa de exemplo, enquanto a IA ainda não atende. */
  example: { customer: string; ai: string };
}

export interface BusinessPresetRecipe {
  id: PresetId;
  /** Motor principal: dono das telas de operação e das ferramentas principais da IA. */
  vertical: VerticalId;
  /** Motores somados pela composição (ex.: venda de produtos junto da Agenda). */
  secondaryVerticals: readonly VerticalId[];
  offerPages: readonly PresetOfferPage[];
  /** Vocabulários (`niche_template`) permitidos neste modelo. */
  nicheTemplates: readonly string[];
  /** Jornada do Início até a IA atender, na ordem. */
  homeJourney: readonly HomeStepId[];
  /** O dia e os gráficos do Início. */
  home: HomePieces;
  /** Caminhos de crescimento: só acréscimos, nunca troca do jeito de fechar. */
  growsTo: readonly PresetId[];
}

const AGENDA_NICHES = ['dentist', 'salon', 'aesthetics'] as const;

export const BUSINESS_PRESETS: Record<PresetId, BusinessPresetRecipe> = {
  agenda_services: {
    id: 'agenda_services',
    vertical: 'agenda',
    secondaryVerticals: [],
    offerPages: [{ page: 'services', vertical: 'agenda' }],
    nicheTemplates: AGENDA_NICHES,
    homeJourney: ['hours', 'offers', 'test', 'connect'],
    home: {
      day: 'agenda',
      charts: ['upcoming', 'no_shows'],
      opportunity: 'lapsed_visits',
      example: {
        customer: 'Tem horário na sexta?',
        ai: 'Tenho sexta às 10h e às 16h30. Qual prefere?',
      },
    },
    growsTo: ['agenda_services_products'],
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
    homeJourney: ['hours', 'offers', 'test', 'connect'],
    home: {
      day: 'agenda',
      charts: ['upcoming', 'no_shows'],
      opportunity: 'lapsed_visits',
      example: {
        customer: 'Tem horário na sexta?',
        ai: 'Tenho sexta às 10h e às 16h30. Qual prefere?',
      },
    },
    growsTo: [],
  },
  orders_menu: {
    id: 'orders_menu',
    vertical: 'orders',
    secondaryVerticals: [],
    offerPages: [{ page: 'menu', vertical: 'orders' }],
    nicheTemplates: ['restaurant'],
    homeJourney: ['offers', 'delivery_pix', 'test', 'connect'],
    home: {
      day: 'orders_hours',
      charts: ['top_items_today', 'sales_week'],
      opportunity: 'lapsed_orders',
      example: {
        customer: 'Quero fazer um pedido para entrega',
        ai: 'Claro! O que vai ser hoje, e qual é o endereço?',
      },
    },
    growsTo: [],
  },
  orders_retail: {
    id: 'orders_retail',
    vertical: 'orders',
    secondaryVerticals: [],
    offerPages: [{ page: 'products', vertical: 'orders' }],
    nicheTemplates: ['clothing_store'],
    homeJourney: ['offers', 'delivery_pix', 'test', 'connect'],
    home: {
      day: 'orders_week',
      charts: ['top_items_week', 'new_contacts'],
      opportunity: 'unsold',
      example: {
        customer: 'Ainda tem esse produto?',
        ai: 'Tem, sim. Quer que eu separe para você?',
      },
    },
    growsTo: [],
  },
  link_sales: {
    id: 'link_sales',
    vertical: 'store',
    secondaryVerticals: [],
    offerPages: [{ page: 'products', vertical: 'store', requiresCheckoutLink: true }],
    nicheTemplates: ['online_sales'],
    homeJourney: ['offers', 'test', 'connect'],
    home: {
      day: 'link_week',
      charts: ['contact_to_sale', 'contact_sources'],
      opportunity: 'unsold',
      example: {
        customer: 'Como faço para comprar?',
        ai: 'É por aqui mesmo. Vou te mandar o link.',
      },
    },
    growsTo: [],
  },
  consultive_leads: {
    id: 'consultive_leads',
    vertical: 'consultive',
    // Decisão do titular (07/12/2026): o Consultivo qualifica e já marca a visita ou reunião.
    secondaryVerticals: ['agenda'],
    offerPages: [{ page: 'services', vertical: 'agenda' }],
    nicheTemplates: ['real_estate'],
    homeJourney: ['qualification', 'test', 'connect'],
    home: {
      day: 'funnel',
      charts: ['new_contacts', 'upcoming'],
      opportunity: 'cooling',
      appointment: { one: 'visita', many: 'visitas', feminine: true },
      example: {
        customer: 'Queria saber mais sobre o serviço',
        ai: 'Claro! Me conta o que você precisa e para quando?',
      },
    },
    growsTo: [],
  },
  quotes_services: {
    id: 'quotes_services',
    vertical: 'quotes',
    secondaryVerticals: [],
    offerPages: [{ page: 'services', vertical: 'quotes' }],
    nicheTemplates: ['phone_repair'],
    homeJourney: ['offers', 'deposit_pix', 'test', 'connect'],
    home: {
      day: 'quotes',
      charts: ['quotes_approved', 'quotes_services'],
      opportunity: 'stalled_quotes',
      example: {
        customer: 'Quanto fica para arrumar?',
        ai: 'Me conta o que aconteceu? Se puder, manda uma foto.',
      },
    },
    growsTo: [],
  },
};

export function isPresetId(value: unknown): value is PresetId {
  return typeof value === 'string' && (PRESET_IDS as readonly string[]).includes(value);
}

export function getBusinessPreset(id: PresetId): BusinessPresetRecipe {
  return BUSINESS_PRESETS[id];
}

/** Motor principal seguido dos motores somados, sem repetição. */
export function presetVerticals(id: PresetId): readonly VerticalId[] {
  const recipe = BUSINESS_PRESETS[id];
  return [...new Set([recipe.vertical, ...recipe.secondaryVerticals])];
}

export function isOfferPage(value: unknown): value is OfferPage {
  return typeof value === 'string' && (OFFER_PAGES as readonly string[]).includes(value);
}

export function presetOfferPage(
  id: PresetId | null | undefined,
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
  id: PresetId | null | undefined,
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
  id: PresetId,
  page: OfferPage,
  nicheTemplate?: string | null,
): OfferPageVocabulary {
  const recipe = BUSINESS_PRESETS[id];
  const entry = recipe.offerPages.find((candidate) => candidate.page === page);
  const vertical = recipe.offerPages.length === 1 || !entry ? recipe.vertical : entry.vertical;
  const nicheOverride = resolveNicheTemplate(vertical, nicheTemplate ?? null)?.vocabularyOverride;
  if (!nicheOverride?.catalogLabel) {
    if (id === 'orders_retail' && page === 'products') {
      return { label: 'Produtos', singular: 'produto', plural: 'produtos' };
    }
    if (id === 'consultive_leads' && page === 'services') {
      return { label: 'Serviços', singular: 'serviço', plural: 'serviços' };
    }
  }
  const vocabulary = resolveVerticalVocabulary(vertical, nicheTemplate ?? null);
  return {
    label: vocabulary.catalogLabel,
    singular: vocabulary.catalogItemSingular,
    plural: vocabulary.catalogItemPlural,
  };
}

/** Primeira página de oferta do modelo (o atalho "ofertas" leva até ela). */
export function firstOfferTab(id: PresetId | null | undefined): string | undefined {
  const page = id ? BUSINESS_PRESETS[id].offerPages[0]?.page : undefined;
  return page ? OFFER_PAGE_TABS[page] : undefined;
}

/** O negócio pode crescer de um modelo para o outro (só os caminhos definidos na receita). */
export function canGrowPreset(from: PresetId, to: PresetId): boolean {
  return BUSINESS_PRESETS[from].growsTo.includes(to);
}

export function presetAllowsNiche(id: PresetId, niche: string | null): boolean {
  return niche === null || BUSINESS_PRESETS[id].nicheTemplates.includes(niche);
}

/**
 * Expressão SQL que projeta a vertical principal a partir de `preset_id`. É a mesma expressão da
 * coluna gerada `tenants.vertical` em `migrations/0001_schema.sql`; um teste confere as duas.
 */
export function presetVerticalSql(column: string): string {
  const branches = PRESET_IDS.map(
    (id) => `WHEN '${id}' THEN '${BUSINESS_PRESETS[id].vertical}'`,
  ).join(' ');
  return `CASE ${column} ${branches} END`;
}

/** Modelos que somam esta vertical como motor secundário. */
export function presetsWithSecondary(vertical: VerticalId): readonly PresetId[] {
  return PRESET_IDS.filter((id) => BUSINESS_PRESETS[id].secondaryVerticals.includes(vertical));
}

/** Motores ativos do negócio: o principal e os somados pelo modelo. Sem modelo, nenhum. */
export function businessVerticals(business: { preset_id: PresetId }): readonly VerticalId[] {
  return isPresetId(business.preset_id) ? presetVerticals(business.preset_id) : [];
}

/** Modelos que têm esta vertical como motor, principal ou somado. */
export function presetsWithVertical(vertical: VerticalId): readonly PresetId[] {
  return PRESET_IDS.filter((id) => presetVerticals(id).includes(vertical));
}

/** Condição SQL: o negócio tem esta vertical como motor, principal ou somado. */
export function presetHasVerticalSql(presetColumn: string, vertical: VerticalId): string {
  return `${presetColumn} IN (${presetsWithVertical(vertical)
    .map((id) => `'${id}'`)
    .join(',')})`;
}
