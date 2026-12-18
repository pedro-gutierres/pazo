import { pz } from '../../shared/pz-classes';
import { ChevronIcon, PlusIcon } from '../components/icons';
import type { AgendaBlock } from '../../agenda/agenda-contract';
import { BlockList } from './blocks-list';

/** Valor de "Todos" no campo Profissional: fecha o período para a equipe inteira. */
export const EVERYONE = 'everyone';

/** Rascunho do bloqueio, como o titular digita nos campos. */
export type BlockDraft = {
  professionalId: string;
  date: string;
  start: string;
  /** Término no mesmo dia. */
  end: string;
  multiple: boolean;
  endDate: string;
  endTime: string;
};

export const emptyBlockDraft: BlockDraft = {
  professionalId: '',
  date: '',
  start: '',
  end: '',
  multiple: false,
  endDate: '',
  endTime: '',
};

/** Dia seguinte a `date` (AAAA-MM-DD), mínimo do término quando o bloqueio vira a noite. */
function nextDay(date: string) {
  if (!date) return '';
  const next = new Date(date + 'T12:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** Período do rascunho: início, término e o erro a mostrar quando o término não vem depois. */
export function blockPeriod(draft: BlockDraft) {
  const startsAt = draft.date && draft.start ? draft.date + 'T' + draft.start : '';
  const finalDate = draft.multiple ? draft.endDate : draft.date;
  const finalTime = draft.multiple ? draft.endTime : draft.end;
  const endsAt = finalDate && finalTime ? finalDate + 'T' + finalTime : '';
  const valid = Boolean(
    startsAt && endsAt && endsAt > startsAt && (!draft.multiple || finalDate > draft.date),
  );
  const error =
    startsAt && endsAt && !valid
      ? draft.multiple
        ? 'Escolha um dia de término posterior ao dia inicial.'
        : 'O término precisa ser depois do início.'
      : '';
  return { startsAt, endsAt: valid ? endsAt : '', valid, error, endDateMin: nextDay(draft.date) };
}

/** Aplica a mudança e, ao marcar "Termina em outro dia", sugere o dia seguinte como término. */
export function updateBlockDraft(draft: BlockDraft, patch: Partial<BlockDraft>): BlockDraft {
  const next = { ...draft, ...patch };
  if (next.multiple && !next.endDate) next.endDate = nextDay(next.date);
  return next;
}

export type BlocksState = {
  professionals: { id: number; name: string }[];
  /** `null` até a primeira leitura. */
  blocks: AgendaBlock[] | null;
  solo: boolean;
  /** Sem Agenda no plano ou sem permissão de gestão: os campos ficam travados. */
  locked: boolean;
  canRemove: boolean;
  open: boolean;
  draft: BlockDraft;
};

export type BlocksActions = {
  onOpen: () => void;
  onToggle: (open: boolean) => void;
  onDraft: (patch: Partial<BlockDraft>) => void;
  onSave: () => void;
  onRemove: (block: AgendaBlock) => void;
};

/** Seção "Horários bloqueados" da Agenda, montada dentro de `#agendaBlocksSection`. */
export function BlocksSection({ state, actions }: { state: BlocksState; actions: BlocksActions }) {
  const { draft, locked } = state;
  const period = blockPeriod(draft);
  const change =
    (key: keyof BlockDraft) => (event: { currentTarget: HTMLInputElement | HTMLSelectElement }) =>
      actions.onDraft({ [key]: event.currentTarget.value });
  return (
    <>
      <div class="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div class="flex flex-col gap-1">
          <h3 id="agendaBlocksHeading" class="m-0 text-base font-semibold text-pz-ink">
            Horários bloqueados
          </h3>
          <p id="agendaBlocksHint" class={pz.hint}>
            Períodos em que a IA não oferece horários (ex.: almoço, compromissos pessoais ou
            folgas). Horário de Brasília.
          </p>
        </div>
        <button
          id="btnOpenBlockEditor"
          data-manage-workspace
          hidden={locked}
          type="button"
          class={`${pz.secondary} shrink-0`}
          onClick={actions.onOpen}
        >
          <PlusIcon class="h-4 w-4" />
          Bloquear horário
        </button>
      </div>
      <details
        id="blockEditor"
        data-manage-workspace
        hidden={locked}
        class="group rounded-lg border border-pz-line"
        open={state.open}
        onToggle={(event) => {
          const open = event.currentTarget.open;
          if (open !== state.open) actions.onToggle(open);
        }}
      >
        <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-pz-ink [&::-webkit-details-marker]:hidden">
          Adicionar um bloqueio
          <ChevronIcon class="h-4 w-4 text-pz-muted transition-transform group-open:rotate-180" />
        </summary>
        <form
          id="agendaBlockForm"
          class="flex flex-col gap-3 border-t border-pz-line p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (period.valid) actions.onSave();
          }}
        >
          <input type="hidden" id="blockStart" value={period.startsAt} />
          <input type="hidden" id="blockEnd" value={period.endsAt} />
          <div class="grid grid-cols-2 items-end gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_auto]">
            <label
              id="blockProfessionalField"
              hidden={state.solo}
              class={`${pz.field} col-span-2 lg:col-span-1`}
              for="blockProfessional"
            >
              Profissional
              <select
                id="blockProfessional"
                required
                disabled={locked}
                value={draft.professionalId}
                onChange={change('professionalId')}
              >
                {state.professionals.length > 1 && <option value={EVERYONE}>Todos</option>}
                {state.professionals.map((professional) => (
                  <option key={professional.id} value={String(professional.id)}>
                    {professional.name}
                  </option>
                ))}
              </select>
            </label>
            <label class={`${pz.field} col-span-2 lg:col-span-1`} for="blockDate">
              Dia
              <input
                id="blockDate"
                type="date"
                required
                disabled={locked}
                value={draft.date}
                onChange={change('date')}
              />
            </label>
            <label class={pz.field} for="blockStartTime">
              Das
              <input
                id="blockStartTime"
                type="time"
                required
                disabled={locked}
                value={draft.start}
                onChange={change('start')}
              />
            </label>
            <label
              id="blockEndTimeLabel"
              class={pz.field}
              for="blockEndTime"
              hidden={draft.multiple}
            >
              Até
              <input
                id="blockEndTime"
                type="time"
                required={!draft.multiple}
                disabled={locked || draft.multiple}
                value={draft.end}
                onChange={change('end')}
              />
            </label>
            <button
              type="submit"
              class={`${pz.primary} col-span-2 min-h-11 lg:col-span-1`}
              disabled={locked}
            >
              Salvar bloqueio
            </button>
          </div>
          <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
            <input
              id="blockMultipleDays"
              type="checkbox"
              class={pz.checkbox}
              disabled={locked}
              checked={draft.multiple}
              onChange={(event) => actions.onDraft({ multiple: event.currentTarget.checked })}
            />
            Termina em outro dia
          </label>
          <div id="blockEndPeriod" hidden={!draft.multiple} class="grid max-w-md grid-cols-2 gap-3">
            <label class={pz.field} for="blockEndDate">
              Dia de término
              <input
                id="blockEndDate"
                type="date"
                min={period.endDateMin}
                required={draft.multiple}
                disabled={locked || !draft.multiple}
                value={draft.endDate}
                onChange={change('endDate')}
              />
            </label>
            <label class={pz.field} for="blockEndDayTime">
              Até
              <input
                id="blockEndDayTime"
                type="time"
                required={draft.multiple}
                disabled={locked || !draft.multiple}
                value={draft.endTime}
                onChange={change('endTime')}
              />
            </label>
          </div>
          <p
            id="blockPeriodError"
            class="m-0 text-[13px] text-pz-danger empty:hidden"
            aria-live="polite"
          >
            {period.error}
          </p>
        </form>
      </details>
      <div id="agendaBlocksList" class="flex flex-col" aria-live="polite">
        {state.blocks && (
          <BlockList
            blocks={state.blocks}
            solo={state.solo}
            canRemove={state.canRemove}
            onRemove={actions.onRemove}
          />
        )}
      </div>
    </>
  );
}
