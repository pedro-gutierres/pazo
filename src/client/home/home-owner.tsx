import { useLayoutEffect, useRef } from 'preact/hooks';
import type { HomeQuickAction, WorkspaceHome } from '../../app/workspace/workspace-home-contract';
import { Button } from '../components';

// Início de quem não quer trabalhar: o que a IA pergunta ao dono e os ajustes rápidos do dia.

export type OwnerAnswerState = {
  draft: string;
  sending: boolean;
  /** `expired`: a janela de 24h fechou; `error`: não deu para enviar agora. */
  outcome?: 'expired' | 'error';
  error?: string;
};

export type QuickState = {
  action: HomeQuickAction;
  pause?: {
    workspaceSlug: string;
    labels: string[];
    impactId: string;
    targets: {
      channelAccountId: number;
      label?: string;
      expectedConnectionVersion: number;
      expectedAiVersion: number;
    }[];
  };
  day: string;
  start: string;
  end: string;
  busy: boolean;
  error: string;
};

export type HomePrefillOffer = {
  suggestionKey: string;
  name: string;
  category?: string;
  duration?: string;
  returnAfterDays?: number;
};

export type HomeOpenTarget = {
  itemId?: string;
  section?: string;
  field?: string;
  createCatalogItem?: boolean;
  prefillOffer?: HomePrefillOffer;
};

export type HomeOwnerActions = {
  onOpen: (tab: string, target?: HomeOpenTarget) => void;
  onAnswerInput: (id: string, text: string) => void;
  onAnswer: (id: string) => void;
  onQuick: (action: HomeQuickAction | null) => void;
  onQuickInput: (patch: Partial<Pick<QuickState, 'day' | 'start' | 'end'>>) => void;
  onQuickConfirm: () => void;
  onQuickPauseOne?: (channelAccountId: number) => void;
};

const inputClass =
  'h-11 w-full rounded-lg border border-pz-control bg-pz-panel px-3 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft';

/** Pede você: dúvidas que a IA não soube e perguntou ao dono, com resposta ali mesmo. */
export function OwnerQuestions({
  home,
  answers,
  actions,
}: {
  home: WorkspaceHome;
  answers: Record<string, OwnerAnswerState>;
  actions: HomeOwnerActions;
}) {
  if (!home.owner_questions.length) return null;
  return (
    <section class="flex flex-col gap-3" aria-labelledby="homeAskTitle" data-home-ask>
      <h2 id="homeAskTitle" class="m-0 text-xl font-semibold text-pz-ink">
        Pede você
      </h2>
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        {home.owner_questions.map((item) => {
          const answer = answers[item.id] ?? { draft: '', sending: false };
          const fieldId = `homeAnswer-${item.id}`;
          return (
            <li
              key={item.id}
              data-home-owner-question={item.id}
              class="flex flex-col gap-3 rounded-xl border border-pz-ink bg-pz-panel p-4"
            >
              <div class="flex flex-col gap-0.5">
                <span class="text-[13px] text-pz-muted">{item.contact_name} perguntou</span>
                <span class="text-sm font-semibold text-pz-ink">{item.question}</span>
              </div>
              {answer.outcome === 'expired' ? (
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <p class="m-0 text-[13px] text-pz-muted" role="status">
                    Essa pessoa não fala com a gente há mais de um dia. Abra a conversa para
                    responder.
                  </p>
                  <Button data-home-open="conversas" onClick={() => actions.onOpen('conversas')}>
                    Abrir conversa
                  </Button>
                </div>
              ) : (
                <form
                  class="flex flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!answer.sending && answer.draft.trim()) actions.onAnswer(item.id);
                  }}
                >
                  <label for={fieldId} class="text-[13px] text-pz-muted">
                    Sua resposta vai para o cliente como você escrever
                  </label>
                  <input
                    id={fieldId}
                    class={inputClass}
                    value={answer.draft}
                    maxLength={1000}
                    onInput={(event) => actions.onAnswerInput(item.id, event.currentTarget.value)}
                  />
                  {answer.error && (
                    <p class="m-0 text-[13px] text-pz-danger" role="alert">
                      {answer.error}
                    </p>
                  )}
                  <Button
                    variant="primary"
                    type="submit"
                    class="self-start"
                    disabled={answer.sending || !answer.draft.trim()}
                  >
                    {answer.sending ? 'Enviando…' : 'Responder'}
                  </Button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const QUICK_LABEL: Record<HomeQuickAction, string> = {
  block_time: 'Bloquear um horário',
  close_day: 'Fechar o dia',
  pause_ai: 'Pausar a IA',
};

const QUICK_TITLE: Record<HomeQuickAction, string> = {
  block_time: 'Qual horário a IA não deve oferecer?',
  close_day: 'Fechar a agenda deste dia?',
  pause_ai: 'Pausar a IA em todos os canais?',
};

const QUICK_CONFIRM: Record<HomeQuickAction, string> = {
  block_time: 'Bloquear',
  close_day: 'Fechar o dia',
  pause_ai: 'Pausar',
};

/** Ajustes rápidos: bloquear um horário, fechar o dia e pausar a IA, sem sair do Início. */
export function QuickActions({
  home,
  quick,
  actions,
}: {
  home: WorkspaceHome;
  quick: QuickState | null;
  actions: HomeOwnerActions;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const open = quick !== null;
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element?.showModal) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);
  if (!home.quick_actions.length) return null;
  return (
    <section class="flex flex-wrap gap-2" aria-label="Ajustes rápidos" data-home-quick-actions>
      {home.quick_actions.map((action) => (
        <Button
          key={action}
          variant="secondary"
          data-home-quick={action}
          onClick={() => actions.onQuick(action)}
        >
          {QUICK_LABEL[action]}
        </Button>
      ))}
      <dialog
        ref={dialog}
        id="homeQuickDialog"
        class="pz-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-5"
        aria-labelledby="homeQuickTitle"
        onClose={() => {
          if (open) actions.onQuick(null);
        }}
      >
        {quick && (
          <form
            class="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!quick.busy) actions.onQuickConfirm();
            }}
          >
            <h2 id="homeQuickTitle" class="m-0 text-base font-semibold text-pz-ink">
              {QUICK_TITLE[quick.action]}
            </h2>
            {quick.action !== 'pause_ai' && (
              <label class="flex flex-col gap-1.5 text-sm font-medium text-pz-ink">
                Dia
                <input
                  name="day"
                  type="date"
                  class={inputClass}
                  value={quick.day}
                  onInput={(event) => actions.onQuickInput({ day: event.currentTarget.value })}
                />
              </label>
            )}
            {quick.action === 'block_time' && (
              <div class="flex gap-3">
                <label class="flex flex-1 flex-col gap-1.5 text-sm font-medium text-pz-ink">
                  Das
                  <input
                    name="start"
                    type="time"
                    class={inputClass}
                    value={quick.start}
                    onInput={(event) => actions.onQuickInput({ start: event.currentTarget.value })}
                  />
                </label>
                <label class="flex flex-1 flex-col gap-1.5 text-sm font-medium text-pz-ink">
                  Até
                  <input
                    name="end"
                    type="time"
                    class={inputClass}
                    value={quick.end}
                    onInput={(event) => actions.onQuickInput({ end: event.currentTarget.value })}
                  />
                </label>
              </div>
            )}
            {quick.action === 'pause_ai' && (
              <div class="flex flex-col gap-3">
                <p class="m-0 text-[13px] text-pz-muted">
                  {quick.pause && quick.pause.targets.length === 1 && (
                    <strong class="block">{quick.pause.labels.join(' · ')}</strong>
                  )}
                  As conversas ficam com você. Para a IA voltar, é em Atendimento.
                </p>
                {quick.pause && quick.pause.targets.length > 1 && actions.onQuickPauseOne && (
                  <ul
                    class="m-0 flex list-none flex-col divide-y divide-pz-line rounded-lg border border-pz-line p-0"
                    data-home-pause-list
                  >
                    {quick.pause.targets.map((target, index) => (
                      <li
                        key={target.channelAccountId}
                        class="flex items-center justify-between gap-2 px-3 py-2"
                      >
                        <span class="text-sm font-medium text-pz-ink">
                          {target.label ||
                            quick.pause?.labels[index] ||
                            `Conexão ${target.channelAccountId}`}
                        </span>
                        <Button
                          variant="secondary"
                          data-home-pause-one={target.channelAccountId}
                          disabled={quick.busy}
                          onClick={() => actions.onQuickPauseOne?.(target.channelAccountId)}
                        >
                          Pausar esta conexão
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <p class="m-0 text-[13px] text-pz-danger empty:hidden" role="alert">
              {quick.error}
            </p>
            <div class="flex flex-wrap justify-end gap-2">
              <Button onClick={() => actions.onQuick(null)}>Cancelar</Button>
              <Button
                variant="primary"
                type="submit"
                disabled={quick.busy || (quick.action === 'pause_ai' && !quick.pause)}
              >
                {quick.action === 'pause_ai' && quick.pause && quick.pause.targets.length > 1
                  ? `Pausar todas (${quick.pause.targets.length})`
                  : QUICK_CONFIRM[quick.action]}
              </Button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  );
}
