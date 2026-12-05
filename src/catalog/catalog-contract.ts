import * as v from 'valibot';
import type {
  BotConfig,
  BusinessOffering,
  BusinessTeamStructure,
  CatalogCurrency,
  CatalogItem,
  ProfessionalRecord,
} from '../shared/types';

// Corpos, tipos e funções puras do Catálogo. Roda no painel e no Worker:
// não importe nada que dependa do Worker.

const text = v.nullish(v.string());
const flag = v.optional(v.boolean());

/** Corpo de POST /api/catalog e de PATCH /api/catalog/{id}. `null` apaga o texto opcional. */
export const catalogItemBody = v.strictObject({
  revision: v.optional(v.string()),
  kind: v.optional(v.string()),
  name: text,
  note: text,
  price: text,
  currency: text,
  category: text,
  checked: flag,
  pricing: text,
  // Serviço
  duration: text,
  modality: text,
  professional_ids: v.optional(v.array(v.number())),
  advance_payment: flag,
  payment_methods: v.optional(v.array(v.string())),
  payment_instructions: text,
  // Produto
  checkout_url: text,
  no_checkout_url: flag,
  fulfillment: text,
  confirm_incomplete: flag,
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

export function readCatalogPrice(item: { price?: string; currency?: CatalogCurrency }) {
  if (item.currency !== undefined && !isCatalogCurrency(item.currency)) return;
  const amount = catalogPriceAmount(item.price);
  if (amount !== undefined) return { amount, currency: item.currency ?? 'BRL' };
}

export function formatCatalogPrice(
  item: Parameters<typeof readCatalogPrice>[0],
): string | undefined {
  const price = readCatalogPrice(item);
  if (!price) return;
  const [whole = '0', decimals = ''] = price.amount.split('.');
  return `${price.currency} ${BigInt(whole).toLocaleString('pt-BR')},${decimals.padEnd(2, '0')}`;
}

/** Preço de um item do catálogo para exibir; serviço ou produto gratuito aparece como "Gratuito". */
export function formatOfferPrice(
  item: Parameters<typeof readCatalogPrice>[0] & { pricing?: 'paid' | 'free' },
) {
  if (item.pricing === 'free') return 'Gratuito';
  return formatCatalogPrice(item);
}

/** Preço em centavos de real; `null` sem preço ou em outra moeda. */
export function catalogPriceCents(item: Parameters<typeof readCatalogPrice>[0]): number | null {
  const price = readCatalogPrice(item);
  if (price?.currency !== 'BRL') return null;
  const cents = Math.round(Number.parseFloat(price.amount) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export type ProfessionalScope = { mode: 'all' | 'only'; ids: string[] };
export type StoredCatalogItem = CatalogItem & { id: string };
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

export function catalogItems(config: BotConfig): CatalogItem[] {
  return Array.isArray(config.catalog_items) ? config.catalog_items : [];
}

export function catalogServices(config: BotConfig): StoredCatalogItem[] {
  return catalogItems(config).filter((item): item is StoredCatalogItem =>
    Boolean(item?.id && (!item.kind || item.kind === 'service')),
  );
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
