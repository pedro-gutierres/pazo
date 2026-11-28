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
  if (item.currency || typeof item.price !== 'string') return;

  // Older catalog items stored the currency and amount together as text.
  const legacy = item.price
    .trim()
    .match(/^(R\$|US\$|BRL|USD|EUR|€|\$)?\s*([0-9][0-9.,]*)\s*(BRL|USD|EUR)?$/i);
  if (!legacy) return;
  const code = (legacy[1] ?? legacy[3])?.toUpperCase();
  const currency =
    code === 'US$' || code === '$'
      ? 'USD'
      : code === '€'
        ? 'EUR'
        : isCatalogCurrency(code)
          ? code
          : 'BRL';
  let value = legacy[2];
  if (/^[0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]{1,2})?$/.test(value)) value = value.replaceAll('.', '');
  else if (/^[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?$/.test(value))
    value = value.replaceAll(',', '');
  const normalized = catalogPriceAmount(value);
  if (normalized !== undefined) return { amount: normalized, currency };
}

export function formatCatalogPrice(
  item: Parameters<typeof readCatalogPrice>[0],
): string | undefined {
  const price = readCatalogPrice(item);
  if (!price) return;
  const [whole, decimals = ''] = price.amount.split('.');
  return `${price.currency} ${BigInt(whole).toLocaleString('pt-BR')},${decimals.padEnd(2, '0')}`;
}

export function formatServicePrice(
  item: Parameters<typeof readCatalogPrice>[0] & { pricing?: 'paid' | 'free' },
) {
  if (item.pricing === 'free') return 'Gratuito';
  return item.currency ? (formatCatalogPrice(item) ?? item.price) : item.price;
}
