/** "R$ 1.200,50", "12.5" ou "12" em centavos; vazio ou ilegível vale zero. */
export function typedCents(raw: string): number {
  const text = raw.replace(/[^\d.,]/g, '');
  const plain = text.includes(',')
    ? text.replace(/\./g, '').replace(',', '.')
    : text.replace(/\.(?=\d{3}(\D|$))/g, '');
  const value = Number(plain);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}
