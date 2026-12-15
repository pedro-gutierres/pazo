// Meus negócios (a Conta): junta negócios, métricas do dia e cota de todos os domínios, por isso
// mora na camada de composição. As rotas importam daqui; a consulta fica em overview-repo.ts.
import type { OverviewPeriod } from './overview-contract';

export { accountOverview } from './overview-repo';
export type { Overview, OverviewStatusFilter } from './overview-contract';

const saoPaulo = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function civilDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const millis = Date.parse(value + 'T03:00:00Z');
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === value
    ? millis
    : null;
}

/** Converte o período pedido pela tela (`today`, `7d`, `30d`, `this_month`, `last_month`). */
export function periodRange(period: string, now = Date.now()): OverviewPeriod | null {
  const day = saoPaulo.format(now);
  const today = civilDay(day)!;
  const month = civilDay(day.slice(0, 7) + '-01')!;
  const lastMonth = new Date(month);
  lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
  const starts: Record<string, number> = {
    today,
    '7d': today - 6 * 86_400_000,
    '30d': today - 29 * 86_400_000,
    this_month: month,
    last_month: lastMonth.getTime(),
  };
  const start = Object.hasOwn(starts, period) ? starts[period] : undefined;
  if (start === undefined) return null;
  return {
    start: new Date(start).toISOString(),
    end: new Date(period === 'last_month' ? month : today + 86_400_000).toISOString(),
  };
}
