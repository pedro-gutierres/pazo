import { useLayoutEffect, useRef } from 'preact/hooks';
import {
  getReadyNichePack,
  listReadyNichePacks,
  type NicheAnswerValue,
  type ReadyNicheId,
} from '../../shared/niche-packs';
import { pz } from '../../shared/pz-classes';
import { controlClass, cx } from '../components';
import { PazoIcon } from '../components/pazo-icon';
import {
  canContinue,
  currentStep,
  isLastStep,
  stepQuestion,
  type CreationState,
} from './creation-steps';

export type CreationScreenActions = {
  close: () => void;
  back: () => void;
  changeNiche: () => void;
  togglePreparingForClient: () => void;
  chooseNiche: (id: ReadyNicheId) => void;
  answer: (value: NicheAnswerValue) => void;
  changeText: (field: 'name' | 'answer', value: string) => void;
  openPlan: () => void;
  /** Segue para o próximo passo; no último, cria o negócio e entra no Início. */
  next: () => void;
};

export type CreationScreenProps = { state: CreationState; actions: CreationScreenActions };

const TITLES = {
  niche: 'Com o que você trabalha?',
  name: 'Que nome seus clientes conhecem?',
} as const;

/** Criação curta do negócio em tela cheia: ramo, fechamento (se houver mais de um) e nome. */
export function CreationScreen({ state, actions }: CreationScreenProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (state.open && !dialog.open) dialog.showModal?.();
    if (!state.open && dialog.open) dialog.close();
  }, [state.open]);

  const showBack = state.step > 0;

  return (
    <dialog
      id="businessCreation"
      aria-labelledby="businessCreationTitle"
      class="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-pz-bg p-0 text-pz-ink"
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        actions.close();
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
              onClick={actions.back}
            >
              ← Voltar
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            data-creation-close
            class={pz.iconButton}
            aria-label="Fechar"
            disabled={state.pending}
            onClick={actions.close}
          >
            <PazoIcon name="close" class="h-4 w-4" />
          </button>
        </header>

        <main class="flex flex-1 items-start justify-center overflow-y-auto px-5 pb-10 pt-[8vh]">
          <div class="flex w-full max-w-xl flex-col gap-6">
            <Step state={state} actions={actions} />
          </div>
        </main>
      </div>
    </dialog>
  );
}

function Title({ children }: { children: string }) {
  return (
    <h2 id="businessCreationTitle" class="m-0 text-2xl font-semibold leading-snug text-pz-ink">
      {children}
    </h2>
  );
}

function Step({ state, actions }: CreationScreenProps) {
  const step = currentStep(state);
  const question = stepQuestion(state);
  const answered = question ? state.answers[question.id] : undefined;
  const pack = state.niche ? getReadyNichePack(state.niche) : null;
  const textField = step === 'name' || question?.kind === 'text';

  return (
    <form
      id="businessCreationForm"
      class="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (canContinue(state)) actions.next();
      }}
    >
      {step === 'niche' && (
        <>
          <Title>
            {state.mode === 'rebuild' ? 'Conte de novo: com o que você trabalha?' : TITLES.niche}
          </Title>
          <div class="grid gap-3 sm:grid-cols-3">
            {listReadyNichePacks().map((item) => (
              <button
                key={item.id}
                type="button"
                data-creation-niche={item.id}
                aria-pressed={state.niche === item.id}
                disabled={state.pending}
                class="flex flex-col items-start gap-2 rounded-xl border border-pz-line bg-pz-panel p-4 text-left text-pz-ink hover:border-pz-ink aria-pressed:border-pz-ink"
                onClick={() => actions.chooseNiche(item.id as ReadyNicheId)}
              >
                <PazoIcon name={item.icon} class="h-6 w-6" />
                <span class="text-[15px] font-semibold">{item.label}</span>
                {item.outcomeSummary && (
                  <span class="text-xs font-normal text-pz-muted">{item.outcomeSummary}</span>
                )}
              </button>
            ))}
          </div>
          {state.mode === 'create' && (
            <div class="flex flex-col items-start gap-2 pt-1">
              <button
                id="btnPreparingForClient"
                type="button"
                aria-expanded={state.preparingForClient}
                class="border-0 bg-transparent p-0 text-[13px] font-medium text-pz-muted underline underline-offset-4 hover:text-pz-ink"
                onClick={actions.togglePreparingForClient}
              >
                Estou preparando para um cliente
              </button>
              {state.preparingForClient && (
                <div
                  id="preparingForClientNotice"
                  class="rounded-xl border border-pz-line bg-pz-panel p-3.5 text-[13px] leading-relaxed text-pz-muted"
                >
                  <p class="m-0">
                    Criar por aqui usa o plano e a cobrança da sua conta atual. Se o seu cliente
                    precisa ser o titular da conta e da cobrança, crie o negócio na conta dele e
                    peça acesso pela equipe.
                  </p>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {question && (
        <>
          <Title>{question.text}</Title>
          {question.kind === 'yes_no' && (
            <div class="flex flex-wrap gap-2">
              {[
                { label: 'Sim', value: true },
                { label: 'Não', value: false },
              ].map((option) => (
                <button
                  key={option.label}
                  type="button"
                  data-creation-answer
                  aria-pressed={answered === option.value}
                  class={answered === option.value ? pz.primary : pz.secondary}
                  onClick={() => actions.answer(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
          {question.kind === 'choice' && (
            <div class="flex flex-col gap-2">
              {(question.options ?? []).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  data-creation-answer
                  aria-pressed={answered === option.value}
                  class={answered === option.value ? pz.primary : pz.secondary}
                  onClick={() => actions.answer(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
          {question.kind === 'text' && (
            <input
              id="businessCreationAnswer"
              aria-labelledby="businessCreationTitle"
              maxLength={300}
              class={cx(controlClass, 'h-11 text-base')}
              value={typeof answered === 'string' ? answered : ''}
              onInput={(event) => actions.changeText('answer', event.currentTarget.value)}
            />
          )}
        </>
      )}

      {step === 'name' && (
        <>
          {pack && (
            <div
              id="businessCreationSummary"
              class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pz-line bg-pz-panel px-4 py-3 text-sm"
            >
              <div class="flex flex-wrap items-center gap-2">
                <PazoIcon name={pack.icon} class="h-4 w-4 text-pz-ink" />
                <strong class="font-semibold text-pz-ink">{pack.label}</strong>
                {pack.outcomeSummary && <span class="text-pz-muted">· {pack.outcomeSummary}</span>}
              </div>
              <button
                id="btnChangeCreationNiche"
                type="button"
                disabled={state.pending}
                class="border-0 bg-transparent p-0 text-[13px] font-medium text-pz-muted underline underline-offset-4 hover:text-pz-ink"
                onClick={actions.changeNiche}
              >
                Alterar
              </button>
            </div>
          )}
          <Title>{TITLES.name}</Title>
          <input
            id="businessCreationName"
            aria-labelledby="businessCreationTitle"
            maxLength={120}
            placeholder={pack?.nameExample ?? 'Ex.: Studio Bela'}
            class={cx(controlClass, 'h-11 text-base')}
            value={state.name}
            onInput={(event) => actions.changeText('name', event.currentTarget.value)}
          />
        </>
      )}

      {state.error && (
        <p
          id="businessCreationError"
          role="alert"
          class="m-0 rounded-lg bg-pz-danger-soft p-3 text-[13px] text-pz-danger"
        >
          {state.error}{' '}
          {state.planUrl && (
            <a
              href={state.planUrl}
              class="font-semibold underline"
              onClick={(event) => {
                if (!event.ctrlKey && !event.metaKey && !event.shiftKey) actions.openPlan();
              }}
            >
              Ver meu plano
            </a>
          )}
        </p>
      )}

      {textField && (
        <div class="flex justify-end">
          <button
            type="submit"
            id="businessCreationNext"
            class={pz.primary}
            disabled={state.pending || !canContinue(state)}
          >
            {state.pending ? 'Criando…' : isLastStep(state) ? 'Criar negócio' : 'Continuar'}
          </button>
        </div>
      )}
    </form>
  );
}
