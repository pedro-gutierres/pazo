import { useLayoutEffect, useRef } from 'preact/hooks';
import type { WorkspaceHome } from '../../app/workspace/workspace-home-contract';
import { Button, cx } from '../components';
import { ChannelFields, type SetupChannelActions, type SetupChannelState } from './setup-channels';
import {
  type SetupDraft,
  type SetupPlace,
  setupContext,
  stepReady,
  stepSummary,
} from './setup-draft';
import {
  DeliveryFields,
  type FieldProps,
  LeadQuestionFields,
  OfferFields,
  QuestionFields,
  ScheduleFields,
} from './setup-fields';

// Enquanto a IA ainda não atende: os passos do nicho, respondidos aqui mesmo. A resposta encolhe
// para dentro do bloco dela e a próxima pergunta sobe.

export type SetupState = {
  at: SetupPlace;
  draft: SetupDraft;
  saving: boolean;
  error: string;
  channels: SetupChannelState;
};

export type HomeSetupActions = SetupChannelActions & {
  onGo: (place: SetupPlace) => void;
  onDraft: (change: Partial<SetupDraft>) => void;
  /** Grava o passo aberto; devolve se deu certo. */
  onSave: () => Promise<boolean>;
  /** Segue para o próximo passo depois de gravar. */
  onNext: () => void;
  onSkip: () => void;
  onStart: () => void;
};

const FIELDS = {
  offers: OfferFields,
  schedule: ScheduleFields,
  delivery: DeliveryFields,
  lead_questions: LeadQuestionFields,
  questions: QuestionFields,
} satisfies Record<string, (props: FieldProps) => unknown>;

const still = (element: HTMLElement) =>
  typeof element.animate !== 'function' ||
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

/** O cartão encolhe até o bloco do passo respondido. */
async function shrinkInto(card: HTMLElement | null, tile: HTMLElement | null | undefined) {
  if (!card || !tile || still(card)) return;
  const from = card.getBoundingClientRect();
  const to = tile.getBoundingClientRect();
  const x = to.left + to.width / 2 - from.left - from.width / 2;
  const y = to.top + to.height / 2 - from.top - from.height / 2;
  const shrink = card.animate(
    [
      { transform: 'none', opacity: 1 },
      {
        transform: `translate(${x}px,${y}px) scale(${to.width / from.width},${to.height / from.height})`,
        opacity: 0.15,
      },
    ],
    { duration: 320, easing: 'cubic-bezier(.5,0,.2,1)' },
  );
  // Com a aba escondida a animação pode não terminar: o próximo passo não espera por ela.
  await Promise.race([
    shrink.finished.catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 400)),
  ]);
}

export function SetupPanel({
  home,
  state,
  actions,
}: {
  home: WorkspaceHome;
  state: SetupState;
  actions: HomeSetupActions;
}) {
  const context = setupContext(home);
  const { setup, steps } = context;
  const { at, draft } = state;
  const card = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const shown = useRef(at);

  useLayoutEffect(() => {
    if (shown.current === at) return;
    const answered = shown.current;
    shown.current = at;
    const element = card.current;
    if (element && !still(element)) {
      element.animate(
        [
          { opacity: 0, transform: 'translateY(18px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
      if (setup.steps.find((step) => step.id === answered)?.done)
        tiles.current.get(answered)?.animate([{ transform: 'scale(.95)' }, { transform: 'none' }], {
          duration: 420,
          easing: 'cubic-bezier(.2,.9,.3,1.25)',
        });
    }
    heading.current?.focus({ preventScroll: true });
  }, [at]);

  const step = steps.find((entry) => entry.id === at);
  const isDone = (id: string) => Boolean(setup.steps.find((entry) => entry.id === id)?.done);
  const finish = async () => {
    if (!(await actions.onSave())) return;
    await shrinkInto(card.current, tiles.current.get(at));
    actions.onNext();
  };
  const Fields = step && step.kind !== 'channels' ? FIELDS[step.kind] : null;
  const chosen = [
    (setup.channels.choice === 'whatsapp' || setup.channels.choice === 'both') && 'no WhatsApp',
    (setup.channels.choice === 'instagram' || setup.channels.choice === 'both') && 'no Instagram',
  ].filter(Boolean);

  return (
    <div data-home-setup class="mx-auto flex w-full max-w-[1000px] flex-col gap-3 md:gap-4">
      <ol
        aria-label="Primeiros passos"
        class={cx(
          'm-0 grid list-none grid-cols-2 gap-2 p-0 md:gap-3',
          steps.length === 4 ? 'md:grid-cols-4' : steps.length === 3 && 'md:grid-cols-3',
        )}
      >
        {steps.map((entry) => {
          const current = entry.id === at;
          const done = isDone(entry.id) && !current;
          return (
            <li key={entry.id} class="min-w-0">
              <button
                ref={(element) => {
                  if (element) tiles.current.set(entry.id, element);
                  else tiles.current.delete(entry.id);
                }}
                type="button"
                data-setup-tile={entry.id}
                data-done={done ? '' : undefined}
                aria-current={current ? 'step' : undefined}
                disabled={state.saving}
                onClick={() => !current && actions.onGo(entry.id)}
                class={cx(
                  'flex h-full w-full min-w-0 flex-col justify-center gap-3.5 rounded-2xl border-0 px-3.5 py-2.5 text-left transition-[background-color,color,box-shadow] duration-300',
                  'min-h-[60px] md:min-h-[104px] md:justify-between md:px-4 md:py-3.5',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
                  current
                    ? 'bg-pz-panel text-pz-ink shadow-[inset_0_0_0_2px_var(--pz-ink)]'
                    : done
                      ? 'bg-pz-ink text-pz-on-primary'
                      : 'bg-pz-soft text-pz-muted hover:text-pz-ink',
                )}
              >
                <span
                  aria-hidden="true"
                  class={cx(
                    'h-2.5 w-2.5 rotate-45 rounded-[2px] transition-colors duration-300 max-md:hidden',
                    current ? 'bg-pz-ink' : done ? 'bg-pz-on-primary' : 'bg-pz-control',
                  )}
                />
                <span class="w-full min-w-0">
                  <span class="block text-[15px] font-semibold leading-tight">{entry.tile}</span>
                  {done && (
                    <span class="mt-0.5 block truncate text-[13px] leading-snug opacity-75">
                      {stepSummary(entry, context)}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <section
        ref={card}
        aria-labelledby="homeSetupTitle"
        data-setup-card={at}
        class={cx(
          'flex min-h-[440px] flex-col gap-6 rounded-[20px] bg-pz-panel px-5 py-6 md:gap-7 md:px-10 md:pb-8 md:pt-9',
          !step && 'items-center justify-center text-center',
        )}
      >
        {!step && (
          <span
            aria-hidden="true"
            class="pz-setup-gem mb-3.5 h-11 w-11 rotate-45 rounded-[7px] bg-pz-accent"
          />
        )}
        <h2
          ref={heading}
          id="homeSetupTitle"
          tabIndex={-1}
          class="m-0 text-balance text-[26px] font-semibold leading-[1.12] tracking-[-0.02em] text-pz-ink outline-none md:text-[32px]"
        >
          {step ? step.title : 'Tudo pronto'}
        </h2>
        {step ? (
          <>
            {Fields ? (
              <Fields
                key={step.id}
                step={step}
                draft={draft}
                context={context}
                onDraft={actions.onDraft}
              />
            ) : (
              <ChannelFields
                choice={setup.channels.choice}
                accounts={setup.channels}
                state={state.channels}
                actions={actions}
              />
            )}
            <div class="mt-auto flex flex-col gap-3 pt-2">
              {state.error && (
                <p class="m-0 text-sm text-pz-danger" role="alert">
                  {state.error}
                </p>
              )}
              <div class="flex items-center gap-2">
                <Button
                  variant="primary"
                  class="!min-h-11 !px-5 !text-[15px]"
                  data-setup-next
                  disabled={state.saving || !stepReady(step, draft, context)}
                  onClick={() => void finish()}
                >
                  {isDone(step.id) && step.kind !== 'channels' ? 'Salvar' : 'Continuar'}
                </Button>
                {!isDone(step.id) && (
                  <Button
                    variant="ghost"
                    class="!min-h-11 !text-[15px] !text-pz-muted"
                    data-setup-skip
                    disabled={state.saving}
                    onClick={actions.onSkip}
                  >
                    Agora não
                  </Button>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <p class="m-0 max-w-[44ch] text-[15px] text-pz-muted">
              Quando você ligar, a IA começa a responder quem chamar {chosen.join(' e ')}.
            </p>
            {state.error && (
              <p class="m-0 text-sm text-pz-danger" role="alert">
                {state.error}
              </p>
            )}
            <Button
              variant="primary"
              class="!min-h-11 !px-5 !text-[15px]"
              data-setup-start
              disabled={state.saving}
              onClick={actions.onStart}
            >
              {state.saving ? 'Ligando…' : 'Ligar a IA'}
            </Button>
          </>
        )}
      </section>
    </div>
  );
}
