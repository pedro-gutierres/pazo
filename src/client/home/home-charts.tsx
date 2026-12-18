import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { cx } from '../components';

// Peças de gráfico do Início. Cada marca tem `data-tip`, lida pela dica de `ChartTips`; para quem
// usa leitor de tela, o gráfico inteiro tem o mesmo conteúdo escrito em `summary`.

/** Mostra a dica da marca sob o mouse ou o toque. */
export function ChartTips({ children }: { children: ComponentChildren }) {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const show = (event: PointerEvent) => {
    const mark = event.target instanceof Element ? event.target.closest('[data-tip]') : null;
    const text = mark?.getAttribute('data-tip');
    if (text) setTip({ text, x: event.clientX, y: event.clientY });
    else if (tip) setTip(null);
  };
  return (
    <div
      class="contents"
      onPointerMove={show}
      onPointerDown={show}
      onPointerLeave={() => setTip(null)}
    >
      {children}
      {tip && (
        <div
          aria-hidden="true"
          class="pointer-events-none fixed z-50 whitespace-nowrap rounded-lg bg-pz-ink px-2.5 py-1.5 text-[13px] text-pz-on-primary"
          style={{
            left: `${tip.x}px`,
            top: `${tip.y - 12}px`,
            // Perto da borda direita, a dica abre para a esquerda.
            transform: `translate(${tip.x > window.innerWidth * 0.6 ? '-100%' : '0'}, -100%)`,
          }}
        >
          {tip.text}
        </div>
      )}
    </div>
  );
}

function Plot({
  summary,
  class: className,
  children,
}: {
  summary: string;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <div role="img" aria-label={summary} class={className}>
      {children}
    </div>
  );
}

/** Legenda: a forma acompanha a cor, para ninguém depender só dela. */
export function ChartKey({
  items,
}: {
  items: { label: string; mark: 'solid' | 'outline' | 'soft' }[];
}) {
  return (
    <ul class="m-0 mb-3.5 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-[13px] text-pz-muted">
      {items.map(({ label, mark }) => (
        <li key={label} class="flex items-center gap-2">
          <span
            aria-hidden="true"
            class={cx(
              'h-[11px] w-[11px] rounded-[3px]',
              mark === 'solid' && 'bg-pz-ink',
              mark === 'outline' && 'border-[1.5px] border-pz-ink',
              mark === 'soft' && 'border border-pz-control bg-pz-soft',
            )}
          />
          {label}
        </li>
      ))}
    </ul>
  );
}

export type Bar = { label: string; value: number; tip: string; usual?: number };

/**
 * Barras de uma série só. `focus` destaca a última (hoje) e deixa as outras em cinza; `ai` pinta o
 * destaque de azul, a cor do que a IA fez. `usual` desenha o costume atrás da barra.
 */
export function Bars({
  bars,
  tall,
  focus,
  ai,
}: {
  bars: readonly Bar[];
  tall?: boolean;
  focus?: boolean;
  ai?: boolean;
}) {
  const max = Math.max(1, ...bars.flatMap((bar) => [bar.value, bar.usual ?? 0]));
  const height = (value: number) => `${(value / max) * 100}%`;
  // Muitas barras: rótulo em uma a cada duas ou três, para não encostarem.
  const step = Math.ceil(bars.length / 12);
  return (
    <Plot
      summary={bars.map((bar) => bar.tip).join('. ')}
      class={cx('flex flex-col', tall && 'flex-1')}
    >
      <div class={cx('flex items-stretch gap-0.5', tall ? 'min-h-[150px] flex-1' : 'h-[72px]')}>
        {bars.map((bar, index) => (
          <div
            key={bar.label}
            data-tip={bar.tip}
            class="relative flex min-w-0 flex-1 items-end justify-center"
          >
            {bar.usual !== undefined && (
              <span
                class="absolute bottom-0 w-full max-w-[34px] rounded-t border border-b-0 border-pz-control bg-pz-soft"
                style={{ height: height(bar.usual) }}
              />
            )}
            <span
              data-bar={bar.label}
              class={cx(
                'relative block min-h-[2px] rounded-t',
                bar.usual === undefined ? 'w-full max-w-[34px]' : 'w-[62%] max-w-[22px]',
                !bar.value || (focus && index < bars.length - 1)
                  ? 'bg-pz-control'
                  : ai
                    ? 'bg-pz-accent'
                    : 'bg-pz-ink',
              )}
              style={{ height: height(bar.value) }}
            />
          </div>
        ))}
      </div>
      <div class="flex gap-0.5 pt-1.5 text-xs text-pz-muted">
        {bars.map((bar, index) => (
          <span key={bar.label} class="min-w-0 flex-1 whitespace-nowrap text-center">
            {index % step === 0 ? bar.label : ''}
          </span>
        ))}
      </div>
    </Plot>
  );
}

/** Ranking em linhas, com uma barra fina na proporção do primeiro. */
export function Rank({ rows }: { rows: readonly { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ol class="m-0 flex list-none flex-col gap-4 p-0 text-sm text-pz-ink">
      {rows.map((row) => (
        <li key={row.label}>
          <span class="flex justify-between gap-2.5">
            <span class="truncate">{row.label}</span>
            <span class="tabular-nums">{row.value.toLocaleString('pt-BR')}</span>
          </span>
          <span
            aria-hidden="true"
            class="mt-1.5 block h-[5px] min-w-[2px] rounded-[3px] bg-pz-ink"
            style={{ width: `${(row.value / max) * 100}%` }}
          />
        </li>
      ))}
    </ol>
  );
}

/**
 * Até três etapas ficam lado a lado, cada uma com a largura da quantidade dela. Com mais etapas (ou
 * no celular) elas se empilham, porque lado a lado as pequenas perderiam a proporção.
 */
export function Stages({ stages }: { stages: readonly { label: string; value: number }[] }) {
  const max = Math.max(1, ...stages.map((stage) => stage.value));
  const side = stages.length <= 3;
  return (
    <ul
      class={cx(
        'm-0 flex flex-1 list-none flex-col gap-3.5 p-0',
        side ? 'md:flex-row md:gap-x-1' : 'justify-center',
      )}
    >
      {stages.map((stage, index) => (
        <li
          key={stage.label}
          class={cx('flex min-w-0 flex-col', side && 'md:min-w-[104px]')}
          style={side ? { flexGrow: stage.value || 0.5, flexBasis: 0 } : undefined}
          data-home-stage={stage.label}
        >
          <span
            aria-hidden="true"
            class={cx(
              'block h-3 rounded',
              side &&
                'md:h-auto md:max-h-[160px] md:min-h-[54px] md:!w-full md:flex-1 md:rounded-lg',
              stage.value ? 'bg-pz-ink' : 'bg-pz-soft',
            )}
            style={{
              width: `${Math.max(3, (stage.value / max) * 100)}%`,
              opacity: stage.value && side ? 0.55 ** index : 1,
            }}
          />
          <span
            class={cx('mt-1.5 flex items-baseline gap-2.5', side && 'md:mt-3 md:flex-col md:gap-0')}
          >
            <strong
              class={cx(
                'font-semibold leading-tight text-pz-ink',
                side ? 'text-[26px]' : 'text-lg',
              )}
            >
              {stage.value.toLocaleString('pt-BR')}
            </strong>
            <span class="text-[13px] text-pz-muted">{stage.label}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export type TimelineSlot = {
  id: number;
  /** Horas do dia, com fração (14.5 é 14h30). */
  start: number;
  end: number;
  title: string;
  hour: string;
  tip: string;
  look: 'solid' | 'outline' | 'missed';
};

/** A linha do dia: uma faixa por pessoa e o traço azul de agora. */
export function Timeline({
  from,
  to,
  now,
  lanes,
  empty,
}: {
  from: number;
  to: number;
  now: number;
  lanes: readonly { id: number; name: string; slots: readonly TimelineSlot[] }[];
  empty: string;
}) {
  const at = (hour: number) => ((hour - from) / (to - from)) * 100;
  const named = lanes.length > 1;
  const compact = lanes.length > 4;
  const tips = lanes.flatMap((lane) =>
    lane.slots.map((slot) => (named ? `${lane.name}: ${slot.tip}` : slot.tip)),
  );
  const every = to - from > 14 ? 3 : 2;
  const marks = Array.from(
    { length: Math.floor((to - from) / every) + 1 },
    (_, i) => from + i * every,
  );
  // No celular o dia não cabe inteiro: a linha já abre perto de agora.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box) box.scrollLeft = (box.scrollWidth * at(now)) / 100 - box.clientWidth / 2;
  }, []);
  const columns = { gridTemplateColumns: named ? '84px minmax(0,1fr)' : 'minmax(0,1fr)' };
  return (
    <div ref={scroller} class="flex flex-1 flex-col overflow-x-auto">
      <Plot
        summary={tips.join('. ') || empty}
        class="flex min-w-[680px] md:min-w-[500px] flex-1 flex-col justify-center gap-2"
      >
        {lanes.map((lane) => (
          <div
            key={lane.id}
            class="grid max-h-[110px] flex-1 items-center"
            style={columns}
            data-home-lane={lane.name}
          >
            {named && (
              <span class="sticky left-0 z-[2] flex h-full items-center bg-pz-panel pr-3 text-[13px] text-pz-muted">
                <span class="truncate">{lane.name}</span>
              </span>
            )}
            <div
              class={cx(
                'relative h-full rounded-lg bg-pz-soft',
                compact ? 'min-h-9' : 'min-h-[54px]',
              )}
            >
              {lane.slots.map((slot) => (
                <span
                  key={slot.id}
                  data-tip={slot.tip}
                  data-home-slot={slot.look}
                  class={cx(
                    'absolute inset-y-0 z-[1] overflow-hidden rounded-[7px] border-2 px-1 text-xs leading-tight',
                    compact ? 'py-1.5' : 'py-2',
                    slot.look === 'solid' && 'border-pz-soft bg-pz-ink text-pz-on-primary',
                    slot.look === 'outline' && 'border-pz-ink bg-pz-panel text-pz-ink',
                    slot.look === 'missed' &&
                      'border-dashed border-pz-control text-pz-muted line-through',
                    slot.look !== 'missed' && slot.end <= now && 'opacity-55',
                  )}
                  style={{ left: `${at(slot.start)}%`, width: `${at(slot.end) - at(slot.start)}%` }}
                >
                  <span class="block truncate">{slot.title}</span>
                  {!compact && <span class="block truncate">{slot.hour}</span>}
                </span>
              ))}
              {now >= from && now <= to && (
                <span
                  data-home-now
                  class="absolute -inset-y-1 w-0.5 bg-pz-accent"
                  style={{ left: `${at(now)}%` }}
                />
              )}
            </div>
          </div>
        ))}
        <div class="grid" style={columns}>
          {named && <span />}
          <div class="relative h-[18px] text-xs text-pz-muted">
            {marks.map((hour) => (
              <span
                key={hour}
                class="absolute -translate-x-1/2"
                style={{ left: `${Math.min(98, Math.max(2, at(hour)))}%` }}
              >
                {hour}h
              </span>
            ))}
          </div>
        </div>
      </Plot>
    </div>
  );
}
