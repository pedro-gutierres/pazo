import type {
  HomeChart,
  HomeDay,
  HomePoint,
  WorkspaceHome,
} from '../../app/workspace/workspace-home-contract';
import { type Bar, Bars, ChartKey, Rank, Stages, Timeline, type TimelineSlot } from './home-charts';
import {
  axisLabel,
  chartCopy,
  dayCopy,
  hourText,
  money,
  moneyShort,
  rowLabel,
  usualDay,
} from './home-copy';

// O dia (gráfico grande) e os gráficos pequenos: escolhem a peça certa para cada conteúdo.

const hours = (time: string) => Number(time.slice(0, 2)) + Number(time.slice(3, 5)) / 60;
const count = (value: number) => value.toLocaleString('pt-BR');

function dayBars(
  points: readonly HomePoint[],
  today: string,
  format: (point: HomePoint) => string,
): Bar[] {
  return points.map((point) => {
    const label = axisLabel(point.label, today);
    return { label, value: point.value, tip: `${label}: ${format(point)}` };
  });
}

const sales = (point: HomePoint) =>
  point.count ? `${money(point.value)} em ${count(point.count)}` : money(point.value);

function DayPlot({ day, home }: { day: HomeDay; home: WorkspaceHome }) {
  switch (day.kind) {
    case 'agenda': {
      const lanes = day.people.map((person) => ({
        ...person,
        slots: day.appointments
          .filter((item) => item.person === person.id)
          .map((item): TimelineSlot => {
            const hour = hourText(item.start);
            const note =
              item.state === 'open' ? 'sem confirmar' : item.state === 'missed' ? 'faltou' : '';
            return {
              id: item.id,
              start: hours(item.start),
              end: hours(item.end),
              title: item.contact,
              hour,
              tip: [hour, item.contact, item.service, note].filter(Boolean).join(' · '),
              look:
                item.state === 'confirmed'
                  ? 'solid'
                  : item.state === 'missed'
                    ? 'missed'
                    : 'outline',
            };
          }),
      }));
      if (!lanes.length) return null;
      const open = day.appointments.some((item) => item.state === 'open');
      return (
        <div class="flex flex-1 flex-col">
          {open && (
            <ChartKey
              items={[
                { label: 'Confirmado', mark: 'solid' },
                { label: 'Sem confirmar', mark: 'outline' },
              ]}
            />
          )}
          <Timeline
            from={day.from}
            to={day.to}
            now={hours(day.now)}
            lanes={lanes}
            empty="Nada marcado hoje"
          />
        </div>
      );
    }
    case 'orders_hours': {
      const usual = day.hours.some((hour) => hour.usual !== undefined);
      const position = (hours(day.now) - (day.hours[0]?.hour ?? 0)) / Math.max(1, day.hours.length);
      const now = position >= 0 && position <= 1 ? position : undefined;
      return (
        <div class="flex flex-1 flex-col">
          <ChartKey
            items={[
              { label: 'Pedidos hoje', mark: 'solid' },
              ...(usual
                ? [{ label: `Como costuma ser ${usualDay(home.today)}`, mark: 'soft' } as const]
                : []),
              ...(now === undefined ? [] : [{ label: 'Agora', mark: 'now' } as const]),
            ]}
          />
          <Bars
            tall
            format={count}
            now={now}
            bars={day.hours.map((hour) => ({
              label: `${hour.hour}h`,
              value: hour.value,
              usual: hour.usual,
              tip: `${hour.hour}h: ${count(hour.value)} ${hour.value === 1 ? 'pedido' : 'pedidos'}${hour.usual === undefined ? '' : `, costuma ter ${count(hour.usual)}`}`,
            }))}
          />
        </div>
      );
    }
    case 'sales_week': {
      const total = day.days.reduce((sum, point) => sum + point.value, 0);
      const others = day.days.slice(0, -1);
      const today = day.days.at(-1)?.value ?? 0;
      // Com poucos dias de venda, a média não diz nada.
      const average =
        others.filter((point) => point.value > 0).length >= 3
          ? Math.round((total - today) / others.length / 100) * 100
          : undefined;
      return (
        <div class="flex flex-1 flex-col">
          <div class="flex flex-wrap gap-x-4 text-[13px] text-pz-muted">
            <p class="m-0 mb-3.5">Vendas nos últimos 7 dias: {money(total)}</p>
            {average !== undefined && (
              <ChartKey
                items={[{ label: `Média dos outros dias: ${money(average)}`, mark: 'average' }]}
              />
            )}
          </div>
          <Bars
            tall
            focus
            unit={100}
            format={moneyShort}
            last={today ? money(today) : undefined}
            average={average}
            bars={dayBars(day.days, home.today, sales)}
          />
        </div>
      );
    }
    case 'quotes':
      return (
        <Stages
          stages={[
            { label: 'Esperando seu preço', value: day.waiting },
            { label: 'Esperando o cliente', value: day.sent },
            { label: 'Aprovados para fazer', value: day.approved },
          ]}
        />
      );
    case 'funnel':
      return day.stages.length ? (
        <div class="flex flex-1 flex-col">
          <p class="m-0 mb-3.5 text-[13px] text-pz-muted">Onde estão seus contatos</p>
          <Stages stages={day.stages.map(({ name, count: value }) => ({ label: name, value }))} />
        </div>
      ) : null;
  }
}

/** O dia: a conclusão em uma frase e o gráfico grande. */
export function DayPanel({ day, home }: { day: HomeDay; home: WorkspaceHome }) {
  const copy = dayCopy(day, home);
  return (
    <section
      aria-labelledby="homeDayTitle"
      data-home-day={day.kind}
      class="flex min-w-0 flex-col gap-6 rounded-2xl border border-pz-line bg-pz-panel p-5 md:p-6"
    >
      <div class="flex flex-col gap-1.5">
        <h2
          id="homeDayTitle"
          class="m-0 text-balance text-[25px] font-semibold leading-[1.12] tracking-[-0.02em] text-pz-ink md:text-[30px]"
        >
          {copy.title}
        </h2>
        <p class="m-0 text-[15px] text-pz-muted">{copy.text}</p>
      </div>
      <div class="flex flex-1 flex-col">
        <DayPlot day={day} home={home} />
      </div>
    </section>
  );
}

const MONEY_CHARTS: readonly HomeChart['id'][] = ['sales_week', 'quotes_approved'];
/** Nestes, todas as barras valem igual; nos da semana, o destaque é hoje. */
const EVEN_CHARTS: readonly HomeChart['id'][] = ['upcoming', 'quotes_approved', 'ai_results'];

function SmallChart({ chart, home }: { chart: HomeChart; home: WorkspaceHome }) {
  const copy = chartCopy(chart, home);
  const isMoney =
    MONEY_CHARTS.includes(chart.id) || chart.what === 'orders' || chart.what === 'sales';
  const format = isMoney ? sales : (point: HomePoint) => count(point.value);
  return (
    <section
      data-home-chart={chart.id}
      class="flex min-w-0 flex-col gap-1 border-t border-pz-line p-5 first:border-t-0 md:border-l md:border-t-0 md:px-6 md:first:border-l-0"
    >
      <h3 class="m-0 text-[15px] font-semibold text-pz-ink">{copy.title}</h3>
      {copy.big && (
        <strong class="text-[26px] font-semibold leading-tight tracking-[-0.01em] text-pz-ink">
          {copy.big}
        </strong>
      )}
      {copy.note && <span class="text-[13px] text-pz-muted">{copy.note}</span>}
      {chart.rows && (
        <div class="pt-3">
          <Rank rows={chart.rows.map((row) => ({ ...row, label: rowLabel(chart, row.label) }))} />
        </div>
      )}
      {chart.points && (
        <div class="mt-auto pt-4">
          <Bars
            bars={dayBars(chart.points, home.today, format)}
            focus={!EVEN_CHARTS.includes(chart.id)}
            ai={chart.id === 'ai_conversations' || chart.id === 'ai_results'}
            unit={isMoney ? 100 : 1}
            format={isMoney ? moneyShort : count}
          />
        </div>
      )}
    </section>
  );
}

const COLUMNS = ['', 'md:grid-cols-1', 'md:grid-cols-2', 'md:grid-cols-3'];

export function ChartsRow({ home }: { home: WorkspaceHome }) {
  if (!home.charts.length) return null;
  return (
    <div
      data-home-charts
      class={`grid grid-cols-1 rounded-2xl border border-pz-line bg-pz-panel ${COLUMNS[home.charts.length] ?? COLUMNS[3]}`}
    >
      {home.charts.map((chart) => (
        <SmallChart key={chart.id} chart={chart} home={home} />
      ))}
    </div>
  );
}
