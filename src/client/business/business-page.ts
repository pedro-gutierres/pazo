import { dashboardMounts } from '../dashboard/mounts';
import { agendaHooks } from '../core/agenda-hooks';
import { currentConfig } from '../core/state';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { showToast } from '../core/feedback';
import { loadSidebarWorkspaces } from '../core/workspaces';
import { h } from 'preact';
import type { BotConfig } from '../../shared/types';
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
let error = '';

function draw() {
  if (!root || !draft) return;
  mountScreen(
    root,
    h(BusinessSettingsScreen, {
      state: { draft, meta, dirty, saving, error },
      actions: {
        onChange: (patch) => {
          draft = { ...draft!, ...patch };
          dirty = true;
          error = '';
          draw();
        },
        onSave: (focus) => void saveBusinessConfig(focus),
      },
    }),
  );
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
}) {
  meta = {
    panelName: next.name ?? meta.panelName,
    health: next.health ?? meta.health,
    services: next.services ?? meta.services,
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
  showToast('Configurações salvas.', 'emerald');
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
