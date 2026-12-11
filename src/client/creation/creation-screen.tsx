import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ScheduleDay } from '../../account/business-profile-contract';
import {
  listReadyNichePacks,
  type NicheAnswerValue,
  type ReadyNicheId,
} from '../../shared/niche-packs';
import { pz } from '../../shared/pz-classes';
import { ScheduleEditor } from '../business/schedule-editor';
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
  chooseNiche: (id: ReadyNicheId) => void;
  answer: (value: NicheAnswerValue) => void;
  changeText: (field: 'name' | 'address' | 'answer', value: string) => void;
  changeSchedule: (days: ScheduleDay[]) => void;
  /** Segue para o próximo passo; no último, cria o negócio. */
  next: () => void;
  enter: () => void;
};

export type CreationScreenProps = { state: CreationState; actions: CreationScreenActions };

const TITLES = {
  niche: 'Com o que você trabalha?',
  name: 'Como se chama o seu negócio?',
  team: 'Você trabalha sozinho ou com equipe?',
  address: 'Onde você atende?',
  hours: 'Quais são os seus horários?',
} as const;

/** Criação do negócio em tela cheia: uma pergunta por vez, sem cara de formulário. */
export function CreationScreen({ state, actions }: CreationScreenProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (state.open && !dialog.open) dialog.showModal?.();
    if (!state.open && dialog.open) dialog.close();
  }, [state.open]);

  const showBack = state.step > 0 && !state.done;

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
            {state.done ? (
              <Done name={state.done.name} enter={actions.enter} />
            ) : (
              <Step state={state} actions={actions} />
            )}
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
  const textField = step === 'name' || step === 'address' || question?.kind === 'text';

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
            {listReadyNichePacks().map((pack) => (
              <button
                key={pack.id}
                type="button"
                data-creation-niche={pack.id}
                aria-pressed={state.niche === pack.id}
                disabled={state.pending}
                class="flex flex-col items-start gap-3 rounded-xl border border-pz-line bg-pz-panel p-4 text-left text-[15px] font-semibold text-pz-ink hover:border-pz-ink aria-pressed:border-pz-ink"
                onClick={() => actions.chooseNiche(pack.id as ReadyNicheId)}
              >
                <PazoIcon name={pack.icon} class="h-6 w-6" />
                {pack.label}
              </button>
            ))}
          </div>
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
          <Title>{TITLES.name}</Title>
          <input
            id="businessCreationName"
            aria-labelledby="businessCreationTitle"
            maxLength={120}
            class={cx(controlClass, 'h-11 text-base')}
            value={state.name}
            onInput={(event) => actions.changeText('name', event.currentTarget.value)}
          />
        </>
      )}

      {step === 'team' && (
        <>
          <Title>{TITLES.team}</Title>
          <div class="flex flex-wrap gap-2">
            {(
              [
                ['solo', 'Sozinho'],
                ['team', 'Com equipe'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                data-creation-team={value}
                aria-pressed={state.team === value}
                class={state.team === value ? pz.primary : pz.secondary}
                onClick={() => actions.answer(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}

      {step === 'address' && (
        <>
          <Title>{TITLES.address}</Title>
          <input
            id="businessCreationAddress"
            aria-labelledby="businessCreationTitle"
            maxLength={300}
            placeholder="Rua, número e bairro"
            class={cx(controlClass, 'h-11 text-base')}
            value={state.address}
            onInput={(event) => actions.changeText('address', event.currentTarget.value)}
          />
        </>
      )}

      {step === 'hours' && (
        <>
          <Title>{TITLES.hours}</Title>
          <ScheduleEditor
            days={state.schedule}
            onChange={actions.changeSchedule}
            idPrefix="creation-"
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
            <a href={state.planUrl} class="font-semibold underline">
              Ver meu plano
            </a>
          )}
        </p>
      )}

      {(textField || step === 'hours') && (
        <div class="flex justify-end">
          <button
            type="submit"
            id="businessCreationNext"
            class={pz.primary}
            disabled={state.pending || !canContinue(state)}
          >
            {state.pending ? 'Criando…' : isLastStep(state) ? 'Criar meu negócio' : 'Continuar'}
          </button>
        </div>
      )}
    </form>
  );
}

function Done({ name, enter }: { name: string; enter: () => void }) {
  return (
    <div class="flex flex-col gap-5" data-creation-done>
      <Title>
        {name
          ? `Pronto. Agora é deixar ${name} no ponto.`
          : 'Pronto. Agora é deixar tudo no ponto.'}
      </Title>
      <div class="flex justify-end">
        <button type="button" id="businessCreationEnter" class={pz.primary} onClick={enter}>
          Começar
        </button>
      </div>
    </div>
  );
}
