import { useEffect, useRef, useState } from 'preact/hooks';
import { registerPendingEdit } from '../core/pending-edits';
import { ruleWorkspace } from '../rules/rules-api';
import type {
  AttendanceProfileSummary,
  BehaviorOverridesPatch,
} from '../../attendance/profiles/attendance-profile-contract';
import { pz } from '../../shared/pz-classes';
import type { AttendanceProfilesState } from './attendance-profiles-state';

const TONE_OPTIONS = [
  { value: 'amigavel', label: 'Amigável e próximo' },
  { value: 'profissional', label: 'Profissional e direto' },
  { value: 'sofisticado', label: 'Sofisticado e cuidadoso' },
  { value: 'tecnico', label: 'Técnico e detalhado' },
] as const;

export interface AttendanceProfilesPanelProps {
  state: AttendanceProfilesState;
  onSelect: (profileId: string) => void;
  onCreate: (input: { name: string; copyFromId?: string }) => Promise<boolean> | undefined;
  onRename: (profileId: string, name: string) => Promise<boolean> | undefined;
  onArchive: (profileId: string) => Promise<boolean> | undefined;
}

/** Seletor e criador de atendimentos (oculto quando só há um, salvo ao criar variação). */
export function AttendanceProfilesBar({
  state,
  onSelect,
  onCreate,
  onRename,
  onArchive,
}: AttendanceProfilesPanelProps) {
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  const [copyFromId, setCopyFromId] = useState('');
  const [renameDraft, setRenameDraft] = useState('');

  if (!state.loaded || state.profiles.length === 0) return null;
  const active = state.profiles.find((p) => p.id === state.activeId) ?? state.profiles[0]!;
  const hasMultiple = state.profiles.length > 1;

  if (!hasMultiple && !state.canCreateExtra) return null;

  return (
    <section
      id="attendanceProfilesBar"
      aria-label="Atendimentos do negócio"
      class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-soft p-3.5"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        {hasMultiple ? (
          <div class="flex flex-wrap items-center gap-2">
            <label for="attendanceProfileSelect" class="text-xs font-medium text-pz-muted">
              Atendimento ativo
            </label>
            <select
              id="attendanceProfileSelect"
              class="min-h-9 rounded-lg border border-pz-line bg-pz-panel px-3 py-1.5 text-sm font-medium text-pz-ink"
              value={active.id}
              disabled={state.busy}
              onChange={(event) => onSelect(event.currentTarget.value)}
            >
              {state.profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                  {profile.isDefault ? ' (Principal)' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              id="btnRenameProfile"
              class={pz.secondary}
              disabled={state.busy}
              onClick={() => {
                setRenameDraft(active.name);
                setRenaming((prev) => !prev);
                setCreating(false);
              }}
            >
              Renomear
            </button>
            {!active.isDefault && active.boundAccounts.length === 0 && (
              <button
                type="button"
                id="btnArchiveProfile"
                class={pz.secondary}
                disabled={state.busy}
                onClick={() => void onArchive(active.id)}
              >
                Arquivar
              </button>
            )}
          </div>
        ) : (
          <p class="m-0 text-sm text-pz-muted">
            Quer um atendimento diferente para outro número ou frente?
          </p>
        )}
        {state.canCreateExtra && (
          <button
            type="button"
            id="btnCreateProfile"
            class={pz.secondary}
            disabled={state.busy}
            onClick={() => {
              setNewName('');
              setCopyFromId(active.id);
              setCreating((prev) => !prev);
              setRenaming(false);
            }}
          >
            Criar outro atendimento
          </button>
        )}
      </div>

      {renaming && (
        <form
          id="renameProfileForm"
          class="flex flex-wrap items-end gap-2 border-t border-pz-line pt-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!renameDraft.trim()) return;
            const ok = await onRename(active.id, renameDraft);
            if (ok !== false) setRenaming(false);
          }}
        >
          <div class={`${pz.field} min-w-[200px] flex-1`}>
            <label for="renameProfileInput">Nome do atendimento</label>
            <input
              id="renameProfileInput"
              type="text"
              maxLength={80}
              required
              value={renameDraft}
              onInput={(event) => setRenameDraft(event.currentTarget.value)}
            />
          </div>
          <button type="submit" class={pz.primary} disabled={state.busy || !renameDraft.trim()}>
            Salvar nome
          </button>
          <button type="button" class={pz.secondary} onClick={() => setRenaming(false)}>
            Cancelar
          </button>
        </form>
      )}

      {creating && (
        <form
          id="createProfileForm"
          class="flex flex-wrap items-end gap-3 border-t border-pz-line pt-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!newName.trim()) return;
            const ok = await onCreate({
              name: newName,
              ...(copyFromId ? { copyFromId } : {}),
            });
            if (ok !== false) {
              setCreating(false);
              setNewName('');
            }
          }}
        >
          <div class={`${pz.field} min-w-[200px] flex-1`}>
            <label for="createProfileName">Nome do novo atendimento</label>
            <input
              id="createProfileName"
              type="text"
              maxLength={80}
              required
              placeholder="Ex.: Turma avançada"
              value={newName}
              onInput={(event) => setNewName(event.currentTarget.value)}
            />
          </div>
          <div class={`${pz.field} min-w-[200px]`}>
            <label for="createProfileSource">Começar de</label>
            <select
              id="createProfileSource"
              value={copyFromId}
              onChange={(event) => setCopyFromId(event.currentTarget.value)}
            >
              <option value="">Em branco</option>
              {state.profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  Copiar de {profile.name}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" class={pz.primary} disabled={state.busy || !newName.trim()}>
            Criar atendimento
          </button>
          <button type="button" class={pz.secondary} onClick={() => setCreating(false)}>
            Cancelar
          </button>
        </form>
      )}

      {state.error && (
        <p role="alert" class={`${pz.hint} m-0`}>
          {state.error}
        </p>
      )}
    </section>
  );
}

export interface ProfileOverridesEditorProps {
  profile: AttendanceProfileSummary;
  busy: boolean;
  onSave: (profileId: string, overrides: BehaviorOverridesPatch) => Promise<boolean> | undefined;
}

/** Exceções explícitas por atendimento: herda por padrão; personaliza só ao clicar. */
export function ProfileOverridesEditor({ profile, busy, onSave }: ProfileOverridesEditorProps) {
  const [toneActive, setToneActive] = useState(profile.overrides.tone !== undefined);
  const [tone, setTone] = useState(profile.overrides.tone ?? 'amigavel');
  const [delayActive, setDelayActive] = useState(
    profile.overrides.response_delay_seconds !== undefined,
  );
  const [delay, setDelay] = useState(
    profile.overrides.response_delay_seconds !== undefined
      ? String(profile.overrides.response_delay_seconds)
      : '0',
  );
  const [instructionsActive, setInstructionsActive] = useState(
    Boolean(profile.overrides.custom_instructions),
  );
  const [instructions, setInstructions] = useState(profile.overrides.custom_instructions ?? '');

  const patch: BehaviorOverridesPatch = {
    tone: toneActive ? (tone as BehaviorOverridesPatch['tone']) : null,
    response_delay_seconds: delayActive ? Number(delay) : null,
    custom_instructions: instructionsActive ? instructions.trim() || null : null,
  };
  const valid = !delayActive || (/^\d+$/.test(delay) && Number(delay) <= 90);
  const draft = useRef({ dirty: false, valid, busy, patch, onSave });
  draft.current = {
    dirty:
      patch.tone !== (profile.overrides.tone ?? null) ||
      patch.response_delay_seconds !== (profile.overrides.response_delay_seconds ?? null) ||
      patch.custom_instructions !== (profile.overrides.custom_instructions ?? null),
    valid,
    busy,
    patch,
    onSave,
  };
  const workspace = ruleWorkspace();
  useEffect(
    () =>
      registerPendingEdit({
        id: 'attendance-profile-overrides',
        screenKey: 'atendimento',
        sectionLabel: 'Personalização do atendimento',
        workspaceSlug: workspace,
        guardTabChange: true,
        isDirty: () => draft.current.dirty,
        isSaving: () => draft.current.dirty && draft.current.busy,
        canSave: () => draft.current.valid,
        save: async () => {
          if (
            !draft.current.valid ||
            !(await draft.current.onSave(profile.id, draft.current.patch))
          )
            return false;
          draft.current.dirty = false;
          return true;
        },
        discard: () => {
          setToneActive(profile.overrides.tone !== undefined);
          setTone(profile.overrides.tone ?? 'amigavel');
          setDelayActive(profile.overrides.response_delay_seconds !== undefined);
          setDelay(String(profile.overrides.response_delay_seconds ?? 0));
          setInstructionsActive(Boolean(profile.overrides.custom_instructions));
          setInstructions(profile.overrides.custom_instructions ?? '');
          draft.current.dirty = false;
        },
      }),
    [workspace, profile.id, profile.revision],
  );

  return (
    <section
      id="profileOverridesCard"
      aria-label={`Personalização de ${profile.name}`}
      class={`${pz.panel} flex flex-col gap-4 p-5`}
    >
      <div class="flex flex-col gap-1">
        <h3 class="m-0 text-base font-semibold text-pz-ink">
          Personalização só para {profile.name}
        </h3>
        <p class={`${pz.hint} m-0`}>
          Por padrão este atendimento herda as escolhas gerais acima. Personalize apenas o que for
          diferente aqui.
        </p>
      </div>

      <div class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pz-line p-3">
          <div class="flex flex-col gap-1">
            <span class="text-sm font-medium text-pz-ink">Tom de voz</span>
            <span class={pz.hint}>
              {toneActive ? 'Exceção ativa neste atendimento' : 'Usando o padrão do negócio'}
            </span>
          </div>
          {!toneActive ? (
            <button
              type="button"
              data-override-enable="tone"
              class={pz.secondary}
              disabled={busy}
              onClick={() => setToneActive(true)}
            >
              Usar outro neste atendimento
            </button>
          ) : (
            <div class="flex flex-wrap items-center gap-2">
              <select
                id="profileOverrideTone"
                aria-label="Tom de voz deste atendimento"
                value={tone}
                onChange={(event) => setTone(event.currentTarget.value)}
              >
                {TONE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-override-reset="tone"
                class={pz.secondary}
                disabled={busy}
                onClick={() => {
                  setToneActive(false);
                  void onSave(profile.id, { tone: null });
                }}
              >
                Voltar ao padrão
              </button>
            </div>
          )}
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pz-line p-3">
          <div class="flex flex-col gap-1">
            <span class="text-sm font-medium text-pz-ink">Tempo para responder (segundos)</span>
            <span class={pz.hint}>
              {delayActive ? 'Exceção ativa neste atendimento' : 'Usando o padrão do negócio'}
            </span>
          </div>
          {!delayActive ? (
            <button
              type="button"
              data-override-enable="delay"
              class={pz.secondary}
              disabled={busy}
              onClick={() => setDelayActive(true)}
            >
              Usar outro neste atendimento
            </button>
          ) : (
            <div class="flex flex-wrap items-center gap-2">
              <input
                id="profileOverrideDelay"
                aria-label="Tempo de espera em segundos"
                type="number"
                min={0}
                max={90}
                step={1}
                value={delay}
                onInput={(event) => setDelay(event.currentTarget.value)}
                class="w-24 rounded-lg border border-pz-line bg-pz-panel px-2.5 py-1.5 text-sm text-pz-ink"
              />
              <button
                type="button"
                data-override-reset="delay"
                class={pz.secondary}
                disabled={busy}
                onClick={() => {
                  setDelayActive(false);
                  void onSave(profile.id, { response_delay_seconds: null });
                }}
              >
                Voltar ao padrão
              </button>
            </div>
          )}
        </div>

        <div class="flex flex-col gap-2 rounded-lg border border-pz-line p-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-col gap-1">
              <span class="text-sm font-medium text-pz-ink">Orientação específica</span>
              <span class={pz.hint}>
                {instructionsActive
                  ? 'Exceção ativa neste atendimento'
                  : 'Usando o padrão do negócio'}
              </span>
            </div>
            {!instructionsActive ? (
              <button
                type="button"
                data-override-enable="instructions"
                class={pz.secondary}
                disabled={busy}
                onClick={() => setInstructionsActive(true)}
              >
                Usar outro neste atendimento
              </button>
            ) : (
              <button
                type="button"
                data-override-reset="instructions"
                class={pz.secondary}
                disabled={busy}
                onClick={() => {
                  setInstructionsActive(false);
                  setInstructions('');
                  void onSave(profile.id, { custom_instructions: null });
                }}
              >
                Voltar ao padrão
              </button>
            )}
          </div>
          {instructionsActive && (
            <textarea
              id="profileOverrideInstructions"
              aria-label="Orientação específica deste atendimento"
              rows={3}
              maxLength={700}
              value={instructions}
              onInput={(event) => setInstructions(event.currentTarget.value)}
            />
          )}
        </div>
      </div>

      <div class="flex justify-end">
        <button
          type="button"
          id="saveProfileOverrides"
          class={pz.primary}
          disabled={busy || !valid}
          onClick={() => void onSave(profile.id, patch)}
        >
          Salvar personalização
        </button>
      </div>
    </section>
  );
}
