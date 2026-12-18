import { useLayoutEffect, useRef } from 'preact/hooks';
import type { HomeNeed } from '../../app/workspace/workspace-home-contract';
import { Button, Diamond } from '../components';
import { needCopy } from './home-copy';

// "Precisa de você": o que espera o dono, com a ação de cada caso, e a janela que responde à IA.

/** Quantos itens aparecem antes de "Ver todas". */
const SHOWN = 4;

export type HomeAnswerState = {
  need: HomeNeed;
  draft: string;
  sending: boolean;
  error: string;
  /** A conversa passou de um dia parada: só dá para responder dentro dela. */
  expired: boolean;
};

export type HomeNeedsActions = {
  onNeed: (need: HomeNeed) => void;
  onShowAll: () => void;
  onAnswerInput: (text: string) => void;
  onAnswer: () => void;
  onAnswerClose: () => void;
  onOpenConversation: (need: HomeNeed) => void;
};

const needKey = (need: HomeNeed) =>
  need.questionId ?? `${need.id}:${need.conversation?.id ?? need.tab}`;

export function NeedsPanel({
  needs,
  showAll,
  growing,
  actions,
}: {
  needs: readonly HomeNeed[];
  showAll: boolean;
  growing: boolean;
  actions: HomeNeedsActions;
}) {
  const shown = showAll ? needs : needs.slice(0, SHOWN);
  return (
    <section
      aria-labelledby="homeNeedsTitle"
      data-home-needs
      class="order-first flex min-w-0 flex-col rounded-2xl border border-pz-line bg-pz-panel p-5 md:p-6 lg:order-none"
    >
      {needs.length === 0 ? (
        <div class="my-auto flex flex-col gap-2 py-4 lg:py-6">
          <Diamond size={14} class="mb-2.5 ml-1" />
          <h2 id="homeNeedsTitle" class="m-0 text-[15px] font-semibold text-pz-ink">
            Nada esperando você
          </h2>
          <p class="m-0 text-[15px] text-pz-muted">A IA está cuidando das conversas.</p>
        </div>
      ) : (
        <>
          <h2 id="homeNeedsTitle" class="m-0 text-[15px] font-semibold text-pz-ink">
            Precisa de você
          </h2>
          <ul class="m-0 flex list-none flex-col p-0">
            {shown.map((need, index) => {
              const copy = needCopy(need);
              return (
                <li
                  key={needKey(need)}
                  data-home-need={need.id}
                  class="flex items-center justify-between gap-3 border-t border-pz-line py-3 first:border-t-0 last:pb-0"
                >
                  <div class="min-w-0">
                    <strong class="line-clamp-2 text-[15px] font-medium leading-snug text-pz-ink">
                      {copy.title}
                    </strong>
                    <span class="block pt-0.5 text-[13px] leading-snug text-pz-muted">
                      {copy.detail}
                    </span>
                  </div>
                  <Button
                    variant={index === 0 ? 'primary' : 'secondary'}
                    class="shrink-0"
                    disabled={need.id === 'grow_products' && growing}
                    aria-label={`${copy.action}: ${copy.title}`}
                    onClick={() => actions.onNeed(need)}
                  >
                    {copy.action}
                  </Button>
                </li>
              );
            })}
          </ul>
          {shown.length < needs.length && (
            <Button
              variant="ghost"
              class="-ml-4 mt-2 self-start"
              data-home-all
              onClick={actions.onShowAll}
            >
              Ver todas ({needs.length})
            </Button>
          )}
        </>
      )}
    </section>
  );
}

/** Responde à dúvida que a IA não soube, sem sair do Início. */
export function AnswerDialog({
  answer,
  actions,
}: {
  answer: HomeAnswerState | null;
  actions: HomeNeedsActions;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const open = answer !== null;
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element?.showModal) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      id="homeAnswerDialog"
      class="pz-tracking-dialog pz-root rounded-xl border border-pz-line bg-pz-panel p-5 font-pz text-pz-ink"
      aria-labelledby="homeAnswerTitle"
      onClose={() => {
        if (open) actions.onAnswerClose();
      }}
    >
      {answer && (
        <form
          class="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!answer.sending && answer.draft.trim()) actions.onAnswer();
          }}
        >
          <div class="flex flex-col gap-1">
            <span class="text-[13px] text-pz-muted">{answer.need.who || 'Cliente'} perguntou</span>
            <h2 id="homeAnswerTitle" class="m-0 text-lg font-semibold text-pz-ink">
              {answer.need.about}
            </h2>
          </div>
          {answer.expired ? (
            <p class="m-0 text-sm text-pz-muted" role="status">
              Essa pessoa não fala com a gente há mais de um dia. Abra a conversa para responder.
            </p>
          ) : (
            <label class="flex flex-col gap-1.5 text-[13px] text-pz-muted">
              Sua resposta vai para o cliente como você escrever
              <textarea
                name="answer"
                rows={3}
                maxLength={1000}
                value={answer.draft}
                class="w-full resize-y rounded-lg border border-pz-control bg-pz-panel px-3 py-2.5 text-[15px] text-pz-ink focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft"
                onInput={(event) => actions.onAnswerInput(event.currentTarget.value)}
              />
            </label>
          )}
          <p class="m-0 text-[13px] text-pz-danger empty:hidden" role="alert">
            {answer.error}
          </p>
          <div class="flex flex-wrap justify-end gap-2">
            <Button onClick={actions.onAnswerClose}>
              {answer.expired ? 'Fechar' : 'Cancelar'}
            </Button>
            {answer.expired ? (
              <Button variant="primary" onClick={() => actions.onOpenConversation(answer.need)}>
                Abrir conversa
              </Button>
            ) : (
              <Button
                variant="primary"
                type="submit"
                disabled={answer.sending || !answer.draft.trim()}
              >
                {answer.sending ? 'Enviando…' : 'Responder'}
              </Button>
            )}
          </div>
        </form>
      )}
    </dialog>
  );
}
