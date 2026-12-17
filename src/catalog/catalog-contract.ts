import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';
import { OFFER_PAGES } from '../shared/business-presets';
import { CATALOG_PRICE_TYPES } from '../shared/vertical-contract';
import type {
  BusinessOffering,
  BusinessTeamStructure,
  CatalogCurrency,
  CatalogItem,
  ProfessionalRecord,
  StoredCatalogItem,
} from '../shared/types';

// Corpos, tipos e funções puras do Catálogo. Roda no painel e no Worker:
// não importe nada que dependa do Worker.

const text = v.nullish(v.string());
const flag = v.optional(v.boolean());

/** Corpo de POST /api/catalog e de PATCH /api/catalog/{id}. `null` apaga o texto opcional. */
export const catalogItemBody = v.strictObject({
  impactId: v.optional(v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))),
  revision: v.optional(v.string()),
  /** Página de oferta onde o item mora; dela saem a vertical dona e os campos aceitos. */
  page: v.picklist(OFFER_PAGES),
  kind: v.optional(v.string()),
  name: text,
  note: text,
  price: text,
  price_cents: v.nullish(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
  price_type: v.optional(v.picklist(CATALOG_PRICE_TYPES)),
  currency: text,
  category: text,
  checked: flag,
  pricing: text,
  // Serviço
  duration: text,
  modality: text,
  professional_ids: v.optional(v.array(v.number())),
  deposit_percent: v.nullish(v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(100))),
  payment_methods: v.optional(v.array(v.string())),
  payment_instructions: text,
  return_after_days: v.nullish(v.pipe(v.number(), v.safeInteger())),
  // Produto
  checkout_url: text,
  no_checkout_url: flag,
  fulfillment: text,
  confirm_incomplete: flag,
  // Serviço sob orçamento
  questions: v.optional(v.array(v.string())),
  /** Chave estável quando o item nasce de uma sugestão do pacote de nicho. */
  suggestion_key: v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(120))),
});
export type CatalogItemInput = v.InferOutput<typeof catalogItemBody>;

/** Corpo de DELETE /api/catalog/{id}: a versão do catálogo que a pessoa viu. */
export const catalogDeleteBody = v.strictObject({ revision: v.optional(v.string()) });

export const catalogCurrencies = ['BRL', 'USD', 'EUR'] as const;
export type { CatalogCurrency };

export function isCatalogCurrency(value: unknown): value is CatalogCurrency {
  return catalogCurrencies.some((currency) => currency === value);
}

export function catalogPriceAmount(value: unknown): string | undefined {
  if (typeof value === 'string' && /^[0-9]+(?:[.,][0-9]{1,2})?$/.test(value.trim())) {
    return value.trim().replace(',', '.');
  }
}

/** Converte texto de preço ("120", "19,90", "19.9") para inteiro em centavos. */
export function parseCatalogPriceToCents(value: unknown): number | null {
  const amount = catalogPriceAmount(value);
  if (amount === undefined) return null;
  const [whole = '0', frac = ''] = amount.split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

/** Converte inteiro em centavos para texto decimal limpo ("120" ou "19.90"). */
export function formatCentsAsDecimal(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0 ? String(whole) : `${whole}.${String(rem).padStart(2, '0')}`;
}

export function readCatalogPrice(item: {
  price?: string;
  price_cents?: number | null;
  currency?: CatalogCurrency;
}) {
  if (item.currency !== undefined && !isCatalogCurrency(item.currency)) return;
  if (
    typeof item.price_cents === 'number' &&
    Number.isSafeInteger(item.price_cents) &&
    item.price_cents > 0
  ) {
    return {
      amount: formatCentsAsDecimal(item.price_cents),
      cents: item.price_cents,
      currency: item.currency ?? 'BRL',
    };
  }
  const amount = catalogPriceAmount(item.price);
  if (amount !== undefined) {
    const cents = parseCatalogPriceToCents(amount);
    if (cents !== null) return { amount, cents, currency: item.currency ?? 'BRL' };
  }
}

/** Símbolo de cada moeda, como o cliente lê o preço (R$ 19,90). */
const CURRENCY_SYMBOLS: Record<CatalogCurrency, string> = { BRL: 'R$', USD: 'US$', EUR: '€' };

export function formatCatalogPrice(
  item: Parameters<typeof readCatalogPrice>[0],
): string | undefined {
  const price = readCatalogPrice(item);
  if (!price) return;
  const whole = Math.floor(price.cents / 100);
  const decimals = String(price.cents % 100).padStart(2, '0');
  return `${CURRENCY_SYMBOLS[price.currency]} ${BigInt(whole).toLocaleString('pt-BR')},${decimals}`;
}

/** Preço de um item do catálogo para exibir; serviço ou produto gratuito aparece como "Gratuito". */
export function formatOfferPrice(
  item: Parameters<typeof readCatalogPrice>[0] & {
    pricing?: 'paid' | 'free';
    price_type?: CatalogItem['price_type'];
  },
) {
  if (item.price_type === 'quote') return 'Sob orçamento';
  if (item.pricing === 'free' || item.price_cents === 0) return 'Gratuito';
  const price = formatCatalogPrice(item);
  return price && item.price_type === 'from' ? `A partir de ${price}` : price;
}

/** Preço em centavos de real; `null` sem preço ou em outra moeda. */
export function catalogPriceCents(item: Parameters<typeof readCatalogPrice>[0]): number | null {
  const price = readCatalogPrice(item);
  if (price?.currency !== 'BRL') return null;
  return price.cents > 0 ? price.cents : null;
}

export type ProfessionalScope = { mode: 'all' | 'only'; ids: string[] };
export type { StoredCatalogItem };
export type CatalogEntry = StoredCatalogItem & {
  eligible: boolean;
  pending: string[];
  professional_ids: number[];
};
export type CatalogDirectory = {
  items: CatalogEntry[];
  professionals: { id: number; name: string; all_services: boolean }[];
  agenda: boolean;
  team_structure?: BusinessTeamStructure;
  offerings?: BusinessOffering[];
};

export type CatalogResponse = CatalogDirectory & {
  revision: string;
  item?: CatalogEntry;
};

export function catalogItems(items?: readonly CatalogItem[] | null): CatalogItem[] {
  return Array.isArray(items) ? [...items] : [];
}

/** Serviços da Agenda (agendáveis). O serviço sob orçamento mora em Orçamentos e fica de fora. */
export function catalogServices(items?: readonly CatalogItem[] | null): StoredCatalogItem[] {
  return catalogItems(items).filter((item): item is StoredCatalogItem =>
    Boolean(item?.id && isAgendaService(item)),
  );
}

export function isAgendaService(item: Pick<CatalogItem, 'kind' | 'vertical'>): boolean {
  return (!item.kind || item.kind === 'service') && item.vertical !== 'quotes';
}

export function professionalScope(professional: ProfessionalRecord): ProfessionalScope {
  return professional.catalog_scope_json
    ? (JSON.parse(professional.catalog_scope_json) as ProfessionalScope)
    : { mode: 'all', ids: [] };
}

export function professionalOffers(scope: ProfessionalScope, serviceId: string) {
  return scope.mode === 'all' ? !scope.ids.includes(serviceId) : scope.ids.includes(serviceId);
}

export function productFulfillmentLabel(kind: CatalogItem['kind']) {
  return kind === 'digital'
    ? 'Como o cliente recebe o acesso'
    : 'Condição de entrega deste produto';
}

export const productPaymentInstructionsLabel = 'Como funciona o pagamento desse produto';
export const productFreeInstructionsLabel = 'Como o cliente solicita esse produto';

/** Nome do link do produto: de pagamento, ou de entrega quando o produto é gratuito. */
export function productLinkLabel(pricing?: CatalogItem['pricing']) {
  return pricing === 'free' ? 'Link de entrega' : 'Link de pagamento';
}

export function productInstructionsLabel(pricing?: CatalogItem['pricing']) {
  return pricing === 'free' ? productFreeInstructionsLabel : productPaymentInstructionsLabel;
}

export const productPaymentInstructionsLimit = 1000;
export const servicePaymentMethods = [
  'Pix',
  'Boleto',
  'Transferência bancária',
  'Dinheiro',
  'Cartão de débito',
  'Cartão de crédito à vista',
  'Cartão de crédito parcelado',
  'Outro',
] as const;
export const servicePaymentInstructionsLimit = 1000;

function validCheckoutUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function catalogProductPending(item: Partial<CatalogItem>): string[] {
  const missing: string[] = [];
  const hasText = (value: unknown) => typeof value === 'string' && Boolean(value.trim());
  if (item.vertical === 'orders') {
    if (!hasText(item.name)) missing.push('Nome');
    if (
      item.price_type !== 'by_option' &&
      item.price_type !== 'quote' &&
      item.pricing !== 'free' &&
      !readCatalogPrice(item)
    ) {
      missing.push('Preço');
    }
    return missing;
  }
  if (!hasText(item.name)) missing.push('Nome');
  if (item.kind !== 'physical' && item.kind !== 'digital') missing.push('Tipo');
  if (!hasText(item.note)) missing.push('Descrição');
  if (item.pricing !== 'paid' && item.pricing !== 'free') missing.push('Condição de pagamento');
  if (item.pricing !== 'free' && !readCatalogPrice(item)) missing.push('Preço');
  if (item.no_checkout_url === true) {
    if (!hasText(item.payment_instructions)) missing.push(productInstructionsLabel(item.pricing));
  } else if (!validCheckoutUrl(item.checkout_url)) missing.push(productLinkLabel(item.pricing));
  // Produto físico segue a entrega das Configurações; só o digital precisa dizer como chega.
  if (item.kind === 'digital' && !hasText(item.fulfillment))
    missing.push(productFulfillmentLabel(item.kind));
  return missing;
}

/** O que a IA leu na foto, para o dono revisar antes de salvar. */
export interface ImportedOptionGroupDraft {
  name: string;
  min_select: number;
  max_select: number;
  allow_half_and_half: boolean;
  pricing_rule: 'sum' | 'max' | 'average';
  options: Array<{ name: string; price_cents: number }>;
}

export interface ImportedCatalogDraft {
  name: string;
  description: string;
  category: string;
  price_cents: number | null;
  duration_minutes: number | null;
  option_groups?: ImportedOptionGroupDraft[];
}

export const catalogRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/catalog',
    response: responseOf<CatalogResponse>(),
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/catalog',
    body: catalogItemBody,
    response: responseOf<CatalogResponse>(),
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/catalog/:id',
    body: catalogItemBody,
    response: responseOf<CatalogResponse>(),
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/catalog/:id',
    body: catalogDeleteBody,
    response: responseOf<CatalogResponse>(),
  }),
  /** Formulário com `photo` (arquivo) e `page` (página que recebe os itens). */
  importPhoto: defineRoute({
    method: 'POST',
    path: '/api/catalog/import-photo',
    multipart: true,
    response: responseOf<{ items: ImportedCatalogDraft[] }>(),
  }),
};
