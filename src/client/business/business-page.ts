import { dashboardMounts } from '../dashboard/mounts';
import { agendaHooks } from '../core/agenda-hooks';
import { apiFetch } from '../core/fetch';
import { selectNavigationTab } from '../core/router';
import { currentAccess, currentConfig } from '../core/state';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { showToast } from '../core/feedback';
import { loadSidebarWorkspaces } from '../core/workspaces';
import { confirmAction } from '../ui/confirmation-ui';
import { h } from 'preact';
import type { BotConfig } from '../../shared/types';
import type { AddonId, GrowthAddonId, VerticalId } from '../../shared/vertical-contract';
import { configApi } from './config-api';
import { mountScreen } from '../components';
import {
  type BusinessDraft,
  type BusinessMeta,
  businessPayload,
  draftFromConfig,
  draftIsHealth,
  draftMissing,
  joinPt,
} from './business-draft';
import { BusinessSettingsScreen } from './business-screen';
import { updateCrucialTrainingLockUI } from './business-readiness';
import { reportError } from '../core/report';

// Página Configurações: o rascunho vive aqui, a tela (business-screen.tsx) só desenha.
const root = dashboardMounts.businessSettingsRoot;
let meta: BusinessMeta = { panelName: '', health: false };
let config: BotConfig | null = null;
let draft: BusinessDraft | null = null;
/** A pessoa mexeu no formulário: dados que chegam depois não sobrescrevem o que ela digitou. */
let dirty = false;
let saving = false;
let toolsBusy = false;
let error = '';

function draw() {
  if (!root || !draft) return;
  const access = currentAccess.value;
  const effectiveMeta: BusinessMeta = {
    ...meta,
    vertical: meta.vertical ?? access?.vertical ?? 'agenda',
    nicheTemplate:
      meta.nicheTemplate !== undefined ? meta.nicheTemplate : (access?.niche_template ?? null),
    addons: meta.addons ?? access?.addons ?? [],
  };
  mountScreen(
    root,
    h(BusinessSettingsScreen, {
      state: { draft, meta: effectiveMeta, dirty, saving, toolsBusy, error },
      actions: {
        onChange: (patch) => {
          draft = { ...draft!, ...patch };
          dirty = true;
          error = '';
          draw();
        },
        onSave: (focus) => void saveBusinessConfig(focus),
        onToggleAddon: (addon, enabled) => void toggleWorkspaceAddon(addon, enabled),
        onChangeVertical: (vertical, nicheTemplate) =>
          void switchBusinessVertical(vertical, nicheTemplate),
        onOpenAttendance: () => selectNavigationTab('atendimento'),
        onOpenConnections: () => selectNavigationTab('conexoes'),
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

async function switchBusinessVertical(vertical: VerticalId, nicheTemplate: string | null) {
  if (toolsBusy) return;
  const confirmed = await confirmAction({
    title: 'Trocar tipo de negócio?',
    message: 'Os dados anteriores ficam guardados se você quiser voltar depois.',
    action: 'Trocar tipo',
  });
  if (!confirmed) return;
  toolsBusy = true;
  draw();
  try {
    const res = await apiFetch('/api/workspace/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ vertical, niche_template: nicheTemplate }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Não consegui trocar o tipo agora.');
    meta = {
      ...meta,
      vertical,
      nicheTemplate,
      health: nicheTemplate === 'health_clinic',
      services: vertical !== 'store',
    };
    await loadOnboarding();
    showToast('Tipo do negócio atualizado.', 'emerald');
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Não consegui trocar o tipo agora.', 'rose');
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
    currentConfig.value = data.config || { business_name: '' };
    dirty = false;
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
  health?: boolean;
  services?: boolean;
  vertical?: VerticalId;
  nicheTemplate?: string | null;
  addons?: AddonId[];
}) {
  meta = {
    panelName: next.name ?? meta.panelName,
    health: next.health ?? meta.health,
    services: next.services ?? meta.services,
    vertical: next.vertical ?? meta.vertical,
    nicheTemplate: next.nicheTemplate !== undefined ? next.nicheTemplate : meta.nicheTemplate,
    addons: next.addons ?? meta.addons,
  };
  if (config) rebuild();
}

export async function saveBusinessConfig(focusField?: (id: string) => void) {
  if (!draft || saving) return;
  const missing = draftMissing(draft);
  const firstMissing = missing[0];
  if (firstMissing) {
    error = `Para salvar, falta informar ${joinPt(missing.map((item) => item.label))}.`;
    draw();
    focusField?.(firstMissing.field);
    return;
  }
  const sent = draft;
  saving = true;
  error = '';
  draw();
  try {
    const response = await configApi.saveBusiness(businessPayload(sent));
    const data = await response.json();
    if (!response.ok || !data.success)
      throw new Error(data.error || 'Não foi possível salvar as configurações.');
    config = data.config;
    currentConfig.value = data.config;
    meta = {
      panelName: sent.panelName.trim() || meta.panelName,
      health: draftIsHealth(sent),
    };
    // Volta a ler o salvo, a não ser que a pessoa tenha mexido enquanto salvava.
    if (draft === sent) {
      dirty = false;
      draft = draftFromConfig(config, meta);
    }
  } catch (err) {
    error = err instanceof Error ? err.message : 'Não foi possível salvar as configurações.';
    return;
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
}
