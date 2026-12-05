export const catalogCurrencies = ['BRL', 'USD', 'EUR'] as const;
export type CatalogCurrency = (typeof catalogCurrencies)[number];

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
