import { dashboardMounts } from '../dashboard/mounts';
import { pz } from '../../shared/pz-classes';
import { effect } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { PazoIcon } from '../components/pazo-icon';
import { mountScreen } from '../components/mount';
import {
  closeCreateWorkspaceModal,
  createWorkspaceDialog,
  handleCreateWorkspaceSubmit,
} from './workspaces';

type WorkspaceDialogProps = {
  state: typeof createWorkspaceDialog.value;
  close: () => void;
  changeName: (name: string) => void;
  submit: () => void;
};

function WorkspaceDialog({ state, close, changeName, submit }: WorkspaceDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (state.open && !dialog.open) dialog.showModal();
    if (!state.open && dialog.open) dialog.close();
  }, [state.open]);

  return (
    <dialog
      id="modalCreateWorkspace"
      aria-labelledby="createWorkspaceTitle"
      class="pz-native-modal"
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }}
    >
      <div class={`${pz.dialogCard} max-w-md`}>
        <div class={pz.dialogHead}>
          <h3 id="createWorkspaceTitle" class={pz.dialogTitle}>
            Criar novo negócio
          </h3>
          <button
            type="button"
            data-close-create-workspace
            class={pz.iconButton}
            aria-label="Fechar"
            onClick={close}
          >
            <PazoIcon name="close" class="h-4 w-4" />
          </button>
        </div>
        <div class={pz.dialogBody}>
          <p class={pz.hint}>
            Cada negócio possui sua própria IA, conversas, agenda e conexões independentes de
            WhatsApp e Instagram.
          </p>
          <div
            id="createWsErrorMessage"
            class={`flex flex-wrap items-center gap-2 rounded-lg bg-pz-danger-soft p-3 text-[13px] text-pz-danger${state.error ? '' : ' hidden'}`}
          >
            <span id="createWsErrorText" role="alert">
              {state.error}
            </span>
            <a
              id="createWsPlanLink"
              href={state.planUrl || '#plan'}
              class={`font-semibold text-pz-danger underline${state.planUrl ? '' : ' hidden'}`}
            >
              Ver meu plano
            </a>
          </div>
          <form
            id="formCreateWorkspace"
            class="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div class={pz.field}>
              <label for="newWorkspaceName">Nome do negócio *</label>
              <input
                type="text"
                id="newWorkspaceName"
                autoFocus
                required
                minLength={2}
                maxLength={120}
                placeholder="Ex: Studio Lumi"
                class={pz.control}
                value={state.name}
                onInput={(event) => changeName(event.currentTarget.value)}
              />
              <p class={pz.hint}>
                Use o nome que seus clientes conhecem. Você pode ajustar depois em Configurações.
              </p>
            </div>
            <div class={pz.dialogFoot}>
              <button
                type="button"
                data-close-create-workspace
                class={pz.secondary}
                onClick={close}
              >
                Cancelar
              </button>
              <button
                type="submit"
                id="btnSubmitCreateWorkspace"
                class={pz.primary}
                disabled={state.pending}
              >
                {state.pending && (
                  <PazoIcon name="spinner" class="h-4 w-4 motion-safe:animate-spin" />
                )}
                {state.pending ? 'Criando...' : 'Criar negócio'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </dialog>
  );
}

export function mountWorkspaceDialog() {
  const root = dashboardMounts.workspaceDialogRoot;
  if (!root) return;
  effect(() => {
    mountScreen(
      root,
      <WorkspaceDialog
        state={createWorkspaceDialog.value}
        close={closeCreateWorkspaceModal}
        changeName={(name) => {
          createWorkspaceDialog.value = { ...createWorkspaceDialog.value, name };
        }}
        submit={() => {
          void handleCreateWorkspaceSubmit();
        }}
      />,
    );
  });
}
