import { useLayoutEffect, useRef } from 'preact/hooks';
import {
  getReadyNichePack,
  listReadyNichePacks,
  type ReadyNicheId,
} from '../../shared/niche-packs';
import { pz } from '../../shared/pz-classes';
import { controlClass, cx } from '../components';
import { PazoIcon } from '../components/pazo-icon';
import { canCreate, type CreationState } from './creation-state';

export type CreationScreenActions = {
  close: () => void;
  chooseNiche: (id: ReadyNicheId) => void;
  changeName: (name: string) => void;
  openPlan: () => void;
  /** Cria o negócio e entra no Início dele. */
  create: () => void;
};

/** Conta que já tem todos os negócios do plano. */
export type CreationLimit = { workspaces: number; planUrl: string };

export type CreationScreenProps = {
  state: CreationState;
  limit: CreationLimit | null;
  actions: CreationScreenActions;
};

/** Criação do negócio em tela cheia: o nicho e, depois da escolha, o nome. */
export function CreationScreen({ state, limit, actions }: CreationScreenProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (state.open && !dialog.open) {
      dialog.showModal?.();
      // Sem isto, o navegador destaca o botão de fechar.
      dialog.focus();
    }
    if (!state.open && dialog.open) dialog.close();
  }, [state.open]);

  return (
    <dialog
      id="businessCreation"
      aria-labelledby="businessCreationTitle"
      tabIndex={-1}
      class="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-pz-bg p-0 text-pz-ink outline-none"
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        actions.close();
      }}
    >
      <div class="pz-root flex h-full flex-col font-pz text-pz-ink">
        <header class="flex justify-end px-5 py-4">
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

        <main class="flex flex-1 items-start justify-center overflow-y-auto px-5 pb-10 pt-[4vh] sm:pt-[8vh]">
          <div class="w-full max-w-3xl">
            {limit ? (
              <PlanLimit limit={limit} onOpenPlan={actions.openPlan} />
            ) : (
              <CreationForm state={state} actions={actions} />
            )}
          </div>
        </main>
      </div>
    </dialog>
  );
}

const titleClass = 'm-0 text-2xl font-semibold leading-snug text-pz-ink';

function PlanLimit({ limit, onOpenPlan }: { limit: CreationLimit; onOpenPlan: () => void }) {
  const one = limit.workspaces === 1;
  return (
    <div id="businessCreationLimit" class="flex flex-col items-start gap-3">
      <h2 id="businessCreationTitle" class={titleClass}>
        Seu plano tem {limit.workspaces} {one ? 'negócio' : 'negócios'}
      </h2>
      <p class="m-0 text-[15px] text-pz-muted">
        Para criar outro, mude de plano ou arquive {one ? 'o que você tem' : 'um deles'}.
      </p>
      <a
        href={limit.planUrl}
        class={cx(pz.primary, 'mt-2 no-underline')}
        onClick={(event) => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey) onOpenPlan();
        }}
      >
        Ver planos
      </a>
    </div>
  );
}

function CreationForm({ state, actions }: Omit<CreationScreenProps, 'limit'>) {
  return (
    <form
      id="businessCreationForm"
      class="flex flex-col gap-10"
      onSubmit={(event) => {
        event.preventDefault();
        actions.create();
      }}
    >
      <div class="flex flex-col gap-5">
        <h2 id="businessCreationTitle" class={titleClass}>
          {state.mode === 'rebuild'
            ? 'Conte de novo: com o que você trabalha?'
            : 'Com o que você trabalha?'}
        </h2>
        <div class="grid auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-4">
          {listReadyNichePacks().map((item) => (
            <button
              key={item.id}
              type="button"
              data-creation-niche={item.id}
              aria-pressed={state.niche === item.id}
              disabled={state.pending}
              class="flex flex-col items-start gap-3 rounded-xl border border-pz-line bg-pz-panel p-4 text-left text-pz-ink transition-colors hover:border-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent aria-pressed:border-pz-primary aria-pressed:ring-1 aria-pressed:ring-pz-primary"
              onClick={() => actions.chooseNiche(item.id as ReadyNicheId)}
            >
              <PazoIcon name={item.icon} class="h-6 w-6" />
              <span class="text-[15px] font-semibold leading-snug">{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      {state.niche && <NameField state={state} niche={state.niche} actions={actions} />}
    </form>
  );
}

/** Aparece com a escolha do nicho, já com o cursor no campo; trocar de nicho mantém o nome. */
function NameField({
  state,
  niche,
  actions,
}: Omit<CreationScreenProps, 'limit'> & { niche: ReadyNicheId }) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.focus();
  }, [niche]);

  return (
    <div class="flex flex-col gap-4 motion-safe:animate-[pz-pop-in_.2s_ease-out]">
      <label for="businessCreationName" class="text-lg font-semibold leading-snug text-pz-ink">
        Que nome seus clientes conhecem?
      </label>
      <div class="flex flex-col gap-3 sm:flex-row">
        <input
          ref={input}
          id="businessCreationName"
          maxLength={120}
          autoComplete="off"
          placeholder={getReadyNichePack(niche).nameExample ?? 'Ex.: Studio Bela'}
          class={cx(controlClass, 'h-11 min-w-0 text-base sm:flex-1')}
          value={state.name}
          readOnly={state.pending}
          onInput={(event) => actions.changeName(event.currentTarget.value)}
        />
        <button
          type="submit"
          id="businessCreationSubmit"
          class={cx(pz.primary, 'min-h-11 shrink-0')}
          disabled={state.pending || !canCreate(state)}
        >
          {state.pending ? 'Criando…' : 'Criar negócio'}
        </button>
      </div>
      {state.error && (
        <p
          id="businessCreationError"
          role="alert"
          class="m-0 rounded-lg bg-pz-danger-soft p-3 text-[13px] text-pz-danger"
        >
          {state.error}
        </p>
      )}
    </div>
  );
}
