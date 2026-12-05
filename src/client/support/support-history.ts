import type { SupportSummary } from '../../support/support-contract';

const LABELS = ['Hoje', 'Ontem', 'Esta semana', 'Últimos 30 dias', 'Últimos 6 meses', 'Último ano'];
const DAY_MS = 86_400_000;
const brazilDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function calendarDay(timestamp: number) {
  const parts = Object.fromEntries(
    brazilDay.formatToParts(timestamp).map(({ type, value }) => [type, value]),
  );
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
}

export function groupSupportHistory(conversations: SupportSummary[], now = Date.now()) {
  const today = calendarDay(now);
  const weekStart = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS;
  const sixMonths = new Date(today);
  const dayOfMonth = sixMonths.getUTCDate();
  sixMonths.setUTCMonth(sixMonths.getUTCMonth() - 6, 1);
  const monthEnd = new Date(sixMonths);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  sixMonths.setUTCDate(Math.min(dayOfMonth, monthEnd.getUTCDate()));

  const starts = [today, today - DAY_MS, weekStart, today - 29 * DAY_MS, sixMonths.getTime()];
  const groups = LABELS.map((label) => ({ label, conversations: [] as SupportSummary[] }));
  for (const conversation of conversations) {
    const updated = calendarDay(Date.parse(conversation.updatedAt));
    const group = starts.findIndex((start) => updated >= start);
    const bucket = groups[group === -1 ? groups.length - 1 : group];
    bucket?.conversations.push(conversation);
  }
  return groups.filter((group) => group.conversations.length);
}
