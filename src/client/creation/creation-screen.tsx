import { useLayoutEffect, useRef } from 'preact/hooks';
import type { CreationOutReason } from '../../app/business-creation-contract';
import { pz } from '../../shared/pz-classes';
import { PazoIcon } from '../components/pazo-icon';
import type { CreationState } from './creation-flow';

export type CreationScreenProps = {
  state: CreationState;
  close: () => void;
  back: () => void;
  restart: () => void;
  changeDraft: (draft: string) => void;
  answer: (text: string) => void;
  enter: () => void;
};

const OUT_MESSAGES: Record<CreationOutReason, { title: string; body: string }> = {
  closes_elsewhere: {
    title: 'Acho que o Pazo não é para você agora',
    body: 'Hoje o Pazo funciona melhor quando a conversa termina em venda: horário marcado, pedido ou contato qualificado. Pelo que você contou, seus clientes fecham em outro lugar, e eu não quero te entregar algo pela metade.',
  },
  unsupported: {
    title: 'Ainda não consigo te ajudar com isso',
    body: 'O Pazo funciona melhor quando a conversa no WhatsApp ou no Instagram termina em venda: horário marcado, pedido, link de compra ou contato qualificado. Pelo que você contou, não é o caso do seu negócio.',
  },
  not_ready: {
    title: 'Orçamento pelo WhatsApp chega em breve',
    body: 'Pelo que você contou, seus clientes fecham depois de um orçamento. Essa parte do Pazo fica pronta nos próximos dias, e aí você monta o seu por aqui.',
  },
};

/** Perguntas de criação em tela cheia: uma pergunta por vez, sem cara de formulário. */
export function CreationScreen({
  state,
  close,
  back,
  restart,
  changeDraft,
  answer,
  enter,
}: CreationScreenProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (state.open && !dialog.open) dialog.showModal();
    if (!state.open && dialog.open) dialog.close();
  }, [state.open]);
  useLayoutEffect(() => {
    if (state.open && !state.pending) inputRef.current?.focus();
  }, [state.open, state.pending, state.question.text]);

  const first = state.turns.length === 0;
  const showBack = !first && !state.done && !state.out;

  return (
    <dialog
      id="businessCreation"
      aria-labelledby="businessCreationTitle"
      class="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-pz-bg p-0 text-pz-ink"
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div class="pz-root flex h-full flex-col font-pz text-pz-ink">
        <header class="flex items-center justify-between gap-3 px-5 py-4">
          {showBack ? (
            <button
              type="button"
              data-creation-back
              class={pz.ghost}
              disabled={state.pending}
              onClick={back}
            >
              ← Voltar
            </button>
          ) : (
            <span />
          )}
          {state.max > 0 && !state.done && !state.out && (
            <span class="text-xs text-pz-muted" aria-live="polite">
              {Math.min(state.asked, state.max)} de até {state.max}
            </span>
          )}
          <button
            type="button"
            data-creation-close
            class={pz.iconButton}
            aria-label="Fechar"
            disabled={state.pending}
            onClick={close}
          >
            <PazoIcon name="close" class="h-4 w-4" />
          </button>
        </header>

        <main class="flex flex-1 items-start justify-center overflow-y-auto px-5 pb-10 pt-[8vh]">
          <div class="flex w-full max-w-xl flex-col gap-6">
            {state.done ? (
              <Done name={state.done.name} enter={enter} />
            ) : state.out ? (
              <Out reason={state.out} restart={restart} close={close} />
            ) : (
              <form
                id="businessCreationForm"
                class="flex flex-col gap-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  answer(state.draft);
                }}
              >
                <h2
                  id="businessCreationTitle"
                  class="m-0 text-2xl font-semibold leading-snug text-pz-ink"
                >
                  {state.mode === 'rebuild' && first
                    ? 'Conte de novo: com o que você trabalha?'
                    : state.question.text}
                </h2>

                {state.question.options.length > 0 && (
                  <div class="flex flex-wrap gap-2" data-creation-options>
                    {state.question.options.map((option) => (
                      <button
                        key={option}
                        type="button"
                        class={pz.secondary}
                        disabled={state.pending}
                        onClick={() => answer(option)}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                )}

                <textarea
                  id="businessCreationAnswer"
                  ref={inputRef}
                  rows={first ? 3 : 2}
                  maxLength={600}
                  aria-labelledby="businessCreationTitle"
                  placeholder={
                    first
                      ? 'Ex.: Tenho uma barbearia com mais 2 barbeiros e o pessoal marca pelo WhatsApp'
                      : state.question.options.length
                        ? 'Ou escreva do seu jeito'
                        : ''
                  }
                  class={`${pz.textarea} text-base`}
                  value={state.draft}
                  disabled={state.pending}
                  onInput={(event) => changeDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      answer(state.draft);
                    }
                  }}
                />

                {state.error && (
                  <p
                    id="businessCreationError"
                    role="alert"
                    class="m-0 rounded-lg bg-pz-danger-soft p-3 text-[13px] text-pz-danger"
                  >
                    {state.error}{' '}
                    {state.planUrl && (
                      <a href={state.planUrl} class="font-semibold underline">
                        Ver meu plano
                      </a>
                    )}
                  </p>
                )}

                <div class="flex justify-end">
                  <button
                    type="submit"
                    id="businessCreationNext"
                    class={pz.primary}
                    disabled={state.pending || !state.draft.trim()}
                  >
                    {state.pending ? 'Pensando…' : 'Continuar'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </main>
      </div>
    </dialog>
  );
}

function Done({ name, enter }: { name: string; enter: () => void }) {
  return (
    <div class="flex flex-col gap-5" data-creation-done>
      <h2 id="businessCreationTitle" class="m-0 text-2xl font-semibold leading-snug">
        {name
          ? `Pronto. Agora é deixar ${name} no ponto.`
          : 'Pronto. Agora é deixar tudo no ponto.'}
      </h2>
      <div class="flex justify-end">
        <button type="button" id="businessCreationEnter" class={pz.primary} onClick={enter}>
          Começar
        </button>
      </div>
    </div>
  );
}

function Out({
  reason,
  restart,
  close,
}: {
  reason: CreationOutReason;
  restart: () => void;
  close: () => void;
}) {
  const message = OUT_MESSAGES[reason];
  return (
    <div class="flex flex-col gap-4" data-creation-out={reason}>
      <h2 id="businessCreationTitle" class="m-0 text-2xl font-semibold leading-snug">
        {message.title}
      </h2>
      <p class="m-0 text-[15px] leading-relaxed text-pz-muted">{message.body}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" class={pz.secondary} onClick={close}>
          Fechar
        </button>
        <button type="button" data-creation-restart class={pz.primary} onClick={restart}>
          Contar de novo
        </button>
      </div>
    </div>
  );
}
