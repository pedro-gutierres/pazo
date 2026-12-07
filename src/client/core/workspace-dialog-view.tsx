import { pz } from '../../shared/pz-classes';
import {
  GROWTH_ADDONS,
  VERTICAL_CLIENT_REGISTRY,
  VERTICAL_IDS,
  getClientVertical,
  type GrowthAddonId,
  type VerticalId,
} from '../../shared/vertical-contract';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { PazoIcon } from '../components/pazo-icon';

export interface CreateWorkspaceDialogState {
  open: boolean;
  name: string;
  description: string;
  vertical: VerticalId;
  nicheTemplate: string | null;
  suggestionLabel: string;
  pickingManual: boolean;
  teamChoice: 'solo' | 'team';
  suggesting: boolean;
  error: string;
  planUrl: string;
  pending: boolean;
}

export type WorkspaceDialogProps = {
  state: CreateWorkspaceDialogState;
  close: () => void;
  changeName: (name: string) => void;
  changeDescription: (description: string) => void;
  suggest: () => void;
  toggleManualPicker: () => void;
  selectVertical: (vertical: VerticalId, nicheTemplate: string | null) => void;
  changeTeamChoice: (choice: 'solo' | 'team') => void;
  submit: () => void;
};

export function WorkspaceDialog({
  state,
  close,
  changeName,
  changeDescription,
  suggest,
  toggleManualPicker,
  selectVertical,
  changeTeamChoice,
  submit,
}: WorkspaceDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (state.open && !dialog.open) dialog.showModal();
    if (!state.open && dialog.open) dialog.close();
  }, [state.open]);

  const verticalDef = getClientVertical(state.vertical);
  const includedTools = verticalDef.defaultAddons
    .map((id) => GROWTH_ADDONS[id as GrowthAddonId]?.name)
    .filter(Boolean);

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
      <div class={`${pz.dialogCard} max-w-lg`}>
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
                placeholder="Ex.: Studio Lumi"
                class={pz.control}
                value={state.name}
                onInput={(event) => changeName(event.currentTarget.value)}
              />
            </div>

            <div class={pz.field}>
              <label for="newWorkspaceDescription">
                Conte em uma frase o que você faz (ou cole seu Instagram)
              </label>
              <div class="flex gap-2">
                <input
                  type="text"
                  id="newWorkspaceDescription"
                  maxLength={400}
                  placeholder="Ex.: Tenho uma barbearia no centro ou @barbearialumi"
                  class={`${pz.control} flex-1`}
                  value={state.description}
                  onInput={(event) => changeDescription(event.currentTarget.value)}
                />
                <button
                  type="button"
                  id="btnSuggestWorkspaceVertical"
                  class={pz.secondary}
                  disabled={state.suggesting || state.description.trim().length < 2}
                  onClick={suggest}
                >
                  {state.suggesting ? 'Lendo…' : 'Sugerir'}
                </button>
              </div>
            </div>

            <div
              id="workspaceVerticalSuggestion"
              class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-soft p-4"
            >
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p class="m-0 text-sm font-semibold text-pz-ink">
                    Montamos o Pazo para {state.suggestionLabel}
                  </p>
                  <p class="m-0 mt-1 text-xs text-pz-muted">
                    {verticalDef.name}
                    {includedTools.length ? ` · Com ${includedTools.join(' e ')}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  id="btnChangeWorkspaceVertical"
                  class="text-xs font-medium text-pz-ink underline underline-offset-2 hover:no-underline"
                  onClick={toggleManualPicker}
                >
                  {state.pickingManual ? 'Fechar opções' : 'Não é isso'}
                </button>
              </div>

              {state.pickingManual && (
                <div id="workspaceManualVerticalPicker" class="grid gap-3 pt-1 sm:grid-cols-2">
                  <label class={pz.field}>
                    Tipo principal
                    <select
                      name="vertical"
                      data-native=""
                      class={pz.control}
                      value={state.vertical}
                      onChange={(event) =>
                        selectVertical(event.currentTarget.value as VerticalId, null)
                      }
                    >
                      {VERTICAL_IDS.map((id) => (
                        <option key={id} value={id}>
                          {VERTICAL_CLIENT_REGISTRY[id].name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label class={pz.field}>
                    Modelo do negócio
                    <select
                      name="niche_template"
                      data-native=""
                      class={pz.control}
                      value={state.nicheTemplate ?? ''}
                      onChange={(event) =>
                        selectVertical(state.vertical, event.currentTarget.value || null)
                      }
                    >
                      <option value="">Outro ({verticalDef.name})</option>
                      {verticalDef.nicheTemplates.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>

            {verticalDef.asksSoloOrTeam && (
              <fieldset id="workspaceSoloOrTeam" class="m-0 flex flex-col gap-2 border-0 p-0">
                <legend class="mb-1 text-sm font-semibold text-pz-ink">
                  Você trabalha sozinho ou com mais gente?
                </legend>
                <div class="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['solo', 'Trabalho sozinho'],
                      ['team', 'Tenho equipe'],
                    ] as const
                  ).map(([value, label]) => (
                    <label
                      key={value}
                      class="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-pz-control bg-pz-panel px-3 py-2 text-sm text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:ring-1 has-[:checked]:ring-pz-primary"
                    >
                      <input
                        type="radio"
                        name="team_choice"
                        value={value}
                        checked={state.teamChoice === value}
                        onChange={() => changeTeamChoice(value)}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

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
