// O dia e os gráficos do Início: lê os dados e monta só o que tem o que mostrar.
import { listProfessionals, professionalShift } from '../../agenda';
import type { HomeChartId, HomeDayId, HomePieces } from '../../shared/business-presets';
import {
  aiConversationsByDay,
  aiResultsByDay,
  appointmentsByDay,
  appointmentsOnDay,
  contactsByDay,
  type DayValue,
  nextAppointment,
  openStageCounts,
  ordersByHour,
  ordersNow,
  quotesApprovedByDay,
  quotesNow,
  returnsBookedByDay,
  salesByDay,
  salesEver,
  topOrderItems,
  topQuoteServices,
} from './home-charts-repo';
import type { HomeClock } from './home-clock';
import { periodRange } from './overview';
import { workspaceMetrics } from './overview-repo';
import type {
  HomeAiResult,
  HomeAppointment,
  HomeChart,
  HomeDay,
  HomeNextAppointment,
  HomePoint,
} from './workspace-home-contract';

type Shift = { start: string; end: string };
type Person = { id: number; name: string; shift: (day: string) => Shift | null };

function addDays(day: string, days: number) {
  const next = new Date(day + 'T12:00:00Z');
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

const dayRange = (first: string, days: number) =>
  Array.from({ length: days }, (_, index) => addDays(first, index));

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function fill(days: readonly string[], rows: readonly DayValue[]): HomePoint[] {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return days.map((label) => {
    const row = byDay.get(label);
    return { label, value: row?.value ?? 0, count: row?.count ?? 0 };
  });
}

/** Últimos 7 dias e, com 3 semanas de histórico, a semana anterior para comparar. */
function week(rows: readonly DayValue[], today: string) {
  const points = fill(dayRange(addDays(today, -6), 7), rows);
  const before = fill(dayRange(addDays(today, -13), 7), rows);
  const previous = sum(before.map((point) => point.value));
  const known = rows.some((row) => row.day <= addDays(today, -14));
  return {
    points,
    total: sum(points.map((point) => point.value)),
    ...(known && previous > 0 ? { previous } : {}),
  };
}

/** Histórico que as semanas comparadas precisam. */
const threeWeeksAgo = (today: string) => addDays(today, -20);

const hourOf = (time: string) => Number(time.slice(0, 2)) + Number(time.slice(3, 5)) / 60;

/** Quem trabalha em um dia e o horário do negócio nele (do primeiro que abre ao último que fecha). */
function openHours(people: readonly Person[], day: string): Shift | null {
  const shifts = people.flatMap((person) => person.shift(day) ?? []);
  if (!shifts.length) return null;
  return {
    start: shifts.map((shift) => shift.start).sort()[0]!,
    end: shifts
      .map((shift) => shift.end)
      .sort()
      .at(-1)!,
  };
}

async function upcomingAppointment(
  db: D1Database,
  tenantId: string,
  clock: HomeClock,
): Promise<HomeNextAppointment | null> {
  const row = await nextAppointment(db, tenantId, clock.minute);
  return (
    row && {
      day: row.scheduled_at.slice(0, 10),
      start: row.scheduled_at.slice(11, 16),
      contact: row.contact_name,
      service: row.service_name ?? '',
      person: row.professional_name,
      first: Boolean(row.first),
    }
  );
}

async function agendaDay(
  db: D1Database,
  tenantId: string,
  clock: HomeClock,
  staff: readonly Person[],
): Promise<HomeDay> {
  const [rows, next] = await Promise.all([
    appointmentsOnDay(db, tenantId, clock.today),
    upcomingAppointment(db, tenantId, clock),
  ]);
  const appointments = rows.map(
    (row): HomeAppointment => ({
      id: row.id,
      person: row.professional_id,
      start: row.scheduled_at.slice(11, 16),
      end: row.ends_at.slice(0, 10) > clock.today ? '24:00' : row.ends_at.slice(11, 16),
      contact: row.contact_name,
      service: row.service_name ?? '',
      state:
        row.status === 'no_show'
          ? 'missed'
          : row.status === 'confirmed' || row.status === 'completed'
            ? 'confirmed'
            : 'open',
    }),
  );
  // Quem trabalha hoje e quem tem horário, mesmo fora da escala.
  const people = new Map<number, string>();
  for (const person of staff) if (person.shift(clock.today)) people.set(person.id, person.name);
  for (const row of rows) people.set(row.professional_id, row.professional_name);
  if (!people.size) for (const person of staff) people.set(person.id, person.name);
  const hours = openHours(staff, clock.today);
  const starts = [
    hours ? hourOf(hours.start) : 8,
    ...appointments.map((item) => hourOf(item.start)),
  ];
  const ends = [hours ? hourOf(hours.end) : 18, ...appointments.map((item) => hourOf(item.end))];
  return {
    kind: 'agenda',
    now: clock.minute.slice(11, 16),
    from: Math.floor(Math.min(...starts)),
    to: Math.ceil(Math.max(...ends)),
    people: [...people].map(([id, name]) => ({ id, name })),
    appointments,
    next,
  };
}

async function ordersDay(db: D1Database, tenantId: string, clock: HomeClock): Promise<HomeDay> {
  const [rows, { total, ...stages }] = await Promise.all([
    ordersByHour(db, tenantId, clock.today),
    ordersNow(db, tenantId),
  ]);
  const today = rows.filter((row) => row.day === clock.today);
  const past = rows.filter((row) => row.day < clock.today);
  const weeks = new Set(past.map((row) => row.day)).size;
  const usual = new Map<number, number>();
  if (weeks >= 3)
    for (const row of past) usual.set(row.hour, (usual.get(row.hour) ?? 0) + row.count / weeks);
  const active = [...today, ...(weeks >= 3 ? past : [])].map((row) => row.hour);
  const nowHour = Number(clock.minute.slice(11, 13));
  // Sem movimento ainda, um dia comum de cozinha; com movimento, as horas em que ele acontece.
  const first = active.length ? Math.min(...active) : 11;
  const last = active.length ? Math.max(...active, Math.min(nowHour, 23), first + 7) : 22;
  const count = sum(today.map((row) => row.count));
  return {
    kind: 'orders_hours',
    now: clock.minute.slice(11, 16),
    count,
    cents: sum(today.map((row) => row.cents)),
    first: count === 1 && total === 1,
    stages,
    hours: Array.from({ length: Math.min(last, 23) - first + 1 }, (_, index) => {
      const hour = first + index;
      return {
        hour,
        value: today.find((row) => row.hour === hour)?.count ?? 0,
        ...(weeks >= 3 ? { usual: Math.round(usual.get(hour) ?? 0) } : {}),
      };
    }),
  };
}

async function salesWeekDay(
  db: D1Database,
  tenantId: string,
  clock: HomeClock,
  source: 'orders' | 'link',
): Promise<HomeDay> {
  const [rows, orders, ever] = await Promise.all([
    salesByDay(db, tenantId, source, addDays(clock.today, -6)),
    source === 'orders' ? ordersNow(db, tenantId) : null,
    source === 'link' ? salesEver(db, tenantId) : 0,
  ]);
  const days = fill(dayRange(addDays(clock.today, -6), 7), rows);
  const today = days.at(-1)!;
  return {
    kind: 'sales_week',
    source,
    count: today.count ?? 0,
    cents: today.value,
    first: today.count === 1 && (orders?.total ?? ever) === 1,
    to_prepare: orders ? orders.new + orders.preparing : 0,
    days,
  };
}

async function funnelDay(db: D1Database, tenantId: string, clock: HomeClock): Promise<HomeDay> {
  const [stages, contacts, visits, next] = await Promise.all([
    openStageCounts(db, tenantId),
    contactsByDay(db, tenantId, clock.today),
    appointmentsByDay(db, tenantId, clock.today, addDays(clock.today, 1)),
    upcomingAppointment(db, tenantId, clock),
  ]);
  return {
    kind: 'funnel',
    new_contacts: sum(contacts.map((row) => row.value)),
    visits: sum(visits.map((row) => row.value)),
    next,
    stages,
  };
}

/** Trechos de 7 dias do mês, até hoje. O último junta o que sobra do mês. */
function monthWeeks(rows: readonly DayValue[], today: string): HomePoint[] {
  const todayNumber = Number(today.slice(8));
  return [1, 8, 15, 22]
    .filter((first) => first <= todayNumber)
    .map((first) => {
      const last = first === 22 ? 31 : first + 6;
      const inside = rows.filter((row) => {
        const day = Number(row.day.slice(8));
        return day >= first && day <= last;
      });
      const end = Math.min(last, todayNumber);
      return {
        label: first === end ? String(first) : `${first} a ${end}`,
        value: sum(inside.map((row) => row.value)),
        count: sum(inside.map((row) => row.count)),
      };
    });
}

type ChartContext = {
  db: D1Database;
  tenantId: string;
  clock: HomeClock;
  staff: readonly Person[];
  day: HomeDayId;
};

/** O que a IA fecha em cada jeito de trabalhar. */
const AI_RESULT: Record<HomeDayId, HomeAiResult> = {
  agenda: 'appointments',
  orders_hours: 'orders',
  orders_week: 'orders',
  link_week: 'sales',
  quotes: 'quotes',
  funnel: 'appointments',
};

/** Um gráfico por peça; `null` quando ainda não há o que mostrar. */
async function loadChart(id: HomeChartId, context: ChartContext): Promise<HomeChart | null> {
  const { db, tenantId, clock, staff } = context;
  const { today } = clock;
  const weekStart = addDays(today, -6);
  const monthStart = today.slice(0, 8) + '01';
  const ranked = (rows: { label: string; value: number }[]): HomeChart | null =>
    rows.length ? { id, total: sum(rows.map((row) => row.value)), rows } : null;
  switch (id) {
    case 'upcoming': {
      const days = dayRange(addDays(today, 1), 7);
      const rows = await appointmentsByDay(db, tenantId, days[0]!, addDays(today, 8));
      // Dia em que ninguém trabalha e nada foi marcado não é dia livre: fica fora.
      const points = fill(days, rows).filter(
        (point) => point.value > 0 || !staff.length || openHours(staff, point.label),
      );
      const total = sum(points.map((point) => point.value));
      return total ? { id, total, points } : null;
    }
    case 'returns_booked': {
      const points = fill(
        dayRange(weekStart, 7),
        await returnsBookedByDay(db, tenantId, weekStart),
      );
      const total = sum(points.map((point) => point.value));
      return total ? { id, total, points } : null;
    }
    case 'no_shows': {
      const rows = await appointmentsByDay(db, tenantId, weekStart, addDays(today, 1));
      const points = fill(dayRange(weekStart, 7), rows).map((point) => ({
        label: point.label,
        value: point.count ?? 0,
      }));
      const of = sum(rows.map((row) => row.value));
      return of ? { id, total: sum(points.map((point) => point.value)), of, points } : null;
    }
    case 'top_items_today':
      // Antes do primeiro pedido do dia, valem os da semana.
      return (
        ranked(await topOrderItems(db, tenantId, today)) ?? loadChart('top_items_week', context)
      );
    case 'top_items_week':
      return ranked(await topOrderItems(db, tenantId, weekStart));
    case 'sales_week': {
      const sales = week(await salesByDay(db, tenantId, 'orders', threeWeeksAgo(today)), today);
      return sales.total ? { id, ...sales } : null;
    }
    case 'new_contacts': {
      const rows = await contactsByDay(db, tenantId, threeWeeksAgo(today));
      const contacts = week(rows, today);
      const bought = sum(contacts.points.map((point) => point.count ?? 0));
      return contacts.total ? { id, ...contacts, bought } : null;
    }
    case 'contact_to_sale': {
      const rows = await contactsByDay(db, tenantId, weekStart);
      const total = sum(rows.map((row) => row.value));
      if (!total) return null;
      const bought = sum(rows.map((row) => row.count));
      return {
        id,
        total,
        rows: [
          { label: 'contacts', value: total },
          { label: 'bought', value: bought },
        ],
      };
    }
    case 'contact_sources': {
      const metrics = await workspaceMetrics(db, tenantId, periodRange('7d', clock.now));
      // Tudo direto não compara nada.
      if (!metrics.paid && !metrics.rule) return null;
      const rows = [
        { label: 'ads', value: metrics.paid },
        { label: 'campaign', value: metrics.rule },
        { label: 'direct', value: metrics.organic + metrics.unattributed },
      ].filter((row) => row.value > 0);
      return ranked(rows.sort((a, b) => b.value - a.value));
    }
    case 'quotes_approved': {
      const points = monthWeeks(await quotesApprovedByDay(db, tenantId, monthStart), today);
      const of = sum(points.map((point) => point.count ?? 0));
      return of ? { id, total: sum(points.map((point) => point.value)), of, points } : null;
    }
    case 'quotes_services':
      return ranked(await topQuoteServices(db, tenantId, monthStart));
    case 'ai_results': {
      const what = AI_RESULT[context.day];
      const rows = await aiResultsByDay(db, tenantId, what, monthStart);
      // Nada fechado no mês ainda: as conversas mostram que ela está trabalhando.
      if (!rows.length) return loadChart('ai_conversations', context);
      const points = monthWeeks(rows, today);
      const total = sum(points.map((point) => point.value));
      return { id, what, total, of: sum(points.map((point) => point.count ?? 0)), points };
    }
    case 'ai_conversations': {
      const hours = staff.length
        ? (openHours(staff, today) ?? { start: '24:00', end: '24:00' })
        : null;
      const rows = await aiConversationsByDay(db, tenantId, weekStart, hours);
      const points = fill(dayRange(weekStart, 7), rows);
      if (!sum(points.map((point) => point.value))) return null;
      const last = points.at(-1)!;
      return {
        id,
        total: last.value,
        points: points.map(({ label, value }) => ({ label, value })),
        ...(hours ? { outside_hours: last.count } : {}),
      };
    }
  }
}

export async function loadHomeCharts(
  db: D1Database,
  tenantId: string,
  pieces: HomePieces,
  clock: HomeClock,
  usesAgenda: boolean,
): Promise<{ day: HomeDay; charts: HomeChart[] }> {
  const staff: Person[] = usesAgenda
    ? (await listProfessionals(db, tenantId, true)).map((person) => ({
        id: person.id,
        name: person.name,
        shift: (day) => professionalShift(person, new Date(day + 'T12:00:00Z').getUTCDay()),
      }))
    : [];
  const context: ChartContext = { db, tenantId, clock, staff, day: pieces.day };
  const day = () => {
    switch (pieces.day) {
      case 'agenda':
        return agendaDay(db, tenantId, clock, staff);
      case 'orders_hours':
        return ordersDay(db, tenantId, clock);
      case 'orders_week':
        return salesWeekDay(db, tenantId, clock, 'orders');
      case 'link_week':
        return salesWeekDay(db, tenantId, clock, 'link');
      case 'quotes':
        return quotesNow(db, tenantId).then((quotes): HomeDay => ({ kind: 'quotes', ...quotes }));
      case 'funnel':
        return funnelDay(db, tenantId, clock);
    }
  };
  const [loadedDay, ai, ...loaded] = await Promise.all([
    day(),
    loadChart('ai_results', context),
    ...pieces.charts.map((id) => loadChart(id, context)),
  ]);
  const charts = loaded.filter((chart) => chart !== null);
  // Nos primeiros dias, os contatos novos ocupam o lugar do que ainda não tem dado.
  if (charts.length < pieces.charts.length && !pieces.charts.includes('new_contacts')) {
    const contacts = await loadChart('new_contacts', context);
    if (contacts) charts.push(contacts);
  }
  return { day: loadedDay, charts: ai ? [...charts, ai] : charts };
}
