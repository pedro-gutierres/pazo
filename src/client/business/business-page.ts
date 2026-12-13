import { dashboardMounts } from '../dashboard/mounts';
import { agendaHooks } from '../core/agenda-hooks';
import { dashboardContext } from '../core/context';
import { apiFetch } from '../core/fetch';
import { registerPendingEdit } from '../core/pending-edits';
import { selectNavigationTab } from '../core/router';
import { currentAccess, currentConfig } from '../core/state';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { showToast } from '../core/feedback';
import { loadSidebarWorkspaces } from '../core/workspaces';
import { h } from 'preact';
import type { PresetId } from '../../shared/business-presets';
import type { BotConfig } from '../../shared/types';
import type { GrowthAddonId, VerticalId } from '../../shared/vertical-contract';
import { configApi } from './config-api';
import { mountScreen } from '../components';
import {
  type BusinessDraft,
  type BusinessMeta,
  businessPayload,
  draftFromConfig,
  draftMissing,
  joinPt,
} from './business-draft';
import { BusinessSettingsScreen } from './business-screen';
import { updateCrucialTrainingLockUI } from './business-readiness';
import { reportError } from '../core/report';

// Página Configurações: o rascunho vive aqui, a tela (business-screen.tsx) só desenha.
const root = dashboardMounts.businessSettingsRoot;
let meta: BusinessMeta = { panelName: '' };
let config: BotConfig | null = null;
let profileRevision: string | undefined;
let draft: BusinessDraft | null = null;
/** A pessoa mexeu no formulário: dados que chegam depois não sobrescrevem o que ela digitou. */
let dirty = false;
let saving = false;
let conflict = false;
let toolsBusy = false;
let error = '';

function draw() {
  if (!root || !draft) return;
  const access = currentAccess.value;
  const effectiveMeta: BusinessMeta = {
    ...meta,
    vertical: meta.vertical ?? access?.vertical,
    presetId: meta.presetId ?? access?.preset_id ?? null,
    nicheTemplate:
      meta.nicheTemplate !== undefined ? meta.nicheTemplate : (access?.niche_template ?? null),
    addons: meta.addons ?? access?.addons ?? [],
  };
  mountScreen(
    root,
    h(BusinessSettingsScreen, {
      state: { draft, meta: effectiveMeta, dirty, saving, conflict, toolsBusy, error },
      actions: {
        onChange: (patch) => {
          draft = { ...draft!, ...patch };
          dirty = true;
          error = '';
          draw();
        },
        onSave: (focus) => void saveBusinessConfig(focus),
        onReload: () => void loadBusinessConfig(),
        onToggleAddon: (addon, enabled) => void toggleWorkspaceAddon(addon, enabled),
        onOpenAttendance: () => selectNavigationTab('atendimento'),
        onOpenConnections: () => selectNavigationTab('conexoes'),
        onAddPerson: (opener) => {
          agendaHooks.openProfessionalsModal({
            opener,
            onCreated: async () => {
              await loadOnboarding();
              await loadSidebarWorkspaces();
            },
          });
        },
      },
    }),
  );
}

async function toggleWorkspaceAddon(addon: GrowthAddonId, enabled: boolean) {
  if (toolsBusy) return;
  const base = meta.addons ?? currentAccess.value?.addons ?? [];
  const nextAddons = enabled
    ? Array.from(new Set([...base, addon]))
    : base.filter((item) => item !== addon);
  toolsBusy = true;
  draw();
  try {
    const res = await apiFetch('/api/workspace/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ addons: nextAddons }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Não consegui atualizar a ferramenta agora.');
    meta = { ...meta, addons: nextAddons };
    await loadOnboarding();
    showToast(enabled ? 'Ferramenta ligada no menu.' : 'Ferramenta desligada.', 'emerald');
  } catch (err) {
    showToast(
      err instanceof Error ? err.message : 'Não consegui atualizar a ferramenta agora.',
      'rose',
    );
  } finally {
    toolsBusy = false;
    draw();
  }
}

function rebuild() {
  if (dirty && draft) {
    // Mantém o que foi digitado; só atualiza o que vem do negócio e ainda está vazio.
    if (!draft.panelName) draft = { ...draft, panelName: meta.panelName };
  } else draft = draftFromConfig(config, meta);
  draw();
}

export async function loadBusinessConfig() {
  try {
    const response = await configApi.business();
    if (!response.ok) throw new Error('Não foi possível carregar os dados do negócio.');
    const data = await response.json();
    config = data.config || { business_name: '' };
    profileRevision = typeof data.profileRevision === 'string' ? data.profileRevision : undefined;
    currentConfig.value = data.config || { business_name: '' };
    dirty = false;
    conflict = false;
    error = '';
    rebuild();
    updateCrucialTrainingLockUI();
  } catch (err) {
    reportError('Erro ao carregar configurações do negócio:', err);
  }
}

/** Chamado por `business/settings-page.ts` com os dados do negócio que não estão no `business_profile`. */
export function setBusinessWorkspaceMeta(next: {
  name?: string;
  presetId?: PresetId | null;
  services?: boolean;
  vertical?: VerticalId;
  nicheTemplate?: string | null;
  addons?: GrowthAddonId[];
}) {
  meta = {
    panelName: next.name ?? meta.panelName,
    presetId: next.presetId !== undefined ? next.presetId : meta.presetId,
    services: next.services ?? meta.services,
    vertical: next.vertical ?? meta.vertical,
    nicheTemplate: next.nicheTemplate !== undefined ? next.nicheTemplate : meta.nicheTemplate,
    addons: next.addons ?? meta.addons,
  };
  if (config) rebuild();
}

export async function saveBusinessConfig(focusField?: (id: string) => void): Promise<boolean> {
  if (!draft || saving) return false;
  const missing = draftMissing(draft);
  const firstMissing = missing[0];
  if (firstMissing) {
    error = `Para salvar, falta informar ${joinPt(missing.map((item) => item.label))}.`;
    draw();
    focusField?.(firstMissing.field);
    return false;
  }
  const sent = draft;
  saving = true;
  conflict = false;
  error = '';
  draw();
  try {
    const payload = {
      ...businessPayload(sent),
      ...(profileRevision ? { expectedRevision: profileRevision } : {}),
    };
    const response = await configApi.saveBusiness(payload);
    const data = await response.json();
    if (response.status === 409) {
      conflict = true;
      throw new Error(
        data.error || 'As configurações mudaram em outra sessão. Recarregue antes de salvar.',
      );
    }
    if (!response.ok || !data.success)
      throw new Error(data.error || 'Não foi possível salvar as configurações.');
    config = data.config;
    if (typeof data.profileRevision === 'string') profileRevision = data.profileRevision;
    currentConfig.value = data.config;
    // A resposta do ramo pode ter feito o negócio crescer (salão que passa a vender produtos).
    meta = { ...meta, panelName: sent.panelName.trim() || meta.panelName, presetId: undefined };
    // Volta a ler o salvo, a não ser que a pessoa tenha mexido enquanto salvava.
    if (draft === sent) {
      dirty = false;
      draft = draftFromConfig(config, meta);
    }
  } catch (err) {
    error = err instanceof Error ? err.message : 'Não foi possível salvar as configurações.';
    return false;
  } finally {
    saving = false;
    draw();
  }
  showToast('Tudo pronto por aqui.', 'emerald');
  // O resto do painel (menu, alertas, Agenda) se atualiza depois; uma falha aqui não desfaz o salvo.
  try {
    await loadOnboarding();
    await loadSidebarWorkspaces();
    await agendaHooks.loadProfessionals();
    updateCrucialTrainingLockUI();
  } catch (err) {
    reportError('Erro ao atualizar o painel depois de salvar as configurações:', err);
  }
  return true;
}

registerPendingEdit({
  id: 'business-settings',
  screenKey: 'workspace-settings',
  sectionLabel: 'Configurações do negócio',
  workspaceSlug: dashboardContext.workspaceSlug || '',
  workspaceName: () => meta.panelName || draft?.panelName || undefined,
  isDirty: () => dirty,
  isSaving: () => saving,
  canSave: () => Boolean(draft && draftMissing(draft).length === 0),
  save: () => saveBusinessConfig(),
  discard: () => {
    dirty = false;
    error = '';
    draft = draftFromConfig(config, meta);
    draw();
  },
});
