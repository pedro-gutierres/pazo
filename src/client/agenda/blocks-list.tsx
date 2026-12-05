import { cx } from '../components';

export type AgendaBlock = {
  id: number;
  professional_name: string;
  starts_at: string;
  ends_at: string;
};

/** "02/01/2030 às 09:00–10:00" no mesmo dia; "… até …" quando termina em outro dia. */
export function formatBlockPeriod(start: string, end: string) {
  const format = (value: string) => {
    const [date = '', time = ''] = value.split(/[ T]/);
    const [year = '', month = '', day = ''] = date.split('-');
    return day + '/' + month + '/' + year + ' às ' + time;
  };
  return start.slice(0, 10) === end.slice(0, 10)
    ? format(start) + '–' + end.slice(11, 16)
    : format(start) + ' até ' + format(end);
}

type BlockListProps = {
  blocks: AgendaBlock[];
  /** No modo solo não há nome de profissional para mostrar. */
  solo: boolean;
  canRemove: boolean;
  onRemove: (block: AgendaBlock) => void;
};

/** Bloqueios já salvos, cada um com a ação de remover. */
export function BlockList({ blocks, solo, canRemove, onRemove }: BlockListProps) {
  if (!blocks.length) return <p class="m-0 text-[13px] text-pz-muted">Nenhum horário bloqueado.</p>;
  return (
    <ul class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
      {blocks.map((block) => (
        <li
          key={block.id}
          class="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <span aria-hidden="true" class="h-2 w-2 shrink-0 rotate-45 rounded-[1px] bg-pz-muted" />
            <div class="min-w-0">
              {!solo && (
                <p class="m-0 truncate text-sm font-semibold text-pz-ink">
                  {block.professional_name}
                </p>
              )}
              <p
                class={cx(
                  'm-0 tabular-nums',
                  solo ? 'text-sm text-pz-ink' : 'text-[13px] text-pz-muted',
                )}
              >
                {formatBlockPeriod(block.starts_at, block.ends_at)}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!canRemove}
            aria-label={
              solo ? 'Remover bloqueio' : 'Remover bloqueio de ' + block.professional_name
            }
            onClick={() => onRemove(block)}
            class={cx(
              'inline-flex min-h-8 shrink-0 items-center rounded-lg px-2.5 text-[13px] font-medium text-pz-muted transition-colors',
              'hover:bg-pz-danger-soft hover:text-pz-danger disabled:cursor-not-allowed disabled:opacity-50',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
            )}
          >
            Remover
          </button>
        </li>
      ))}
    </ul>
  );
}
