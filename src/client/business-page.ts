import { agendaHooks } from './core/agenda-hooks';
import { currentConfig } from './core/state';
import './activation-channel-form';
import { h } from 'preact';
import type { BotConfig } from '../shared/types';
import { configApi } from './config-api';
import { mountScreen } from './components';
import {
  type BusinessDraft,
  type BusinessMeta,
  businessPayload,
  draftFromConfig,
  draftIsHealth,
  draftMissing,
  joinPt,
  soloBlocker,
} from './business/business-draft';
import { BusinessSettingsScreen } from './business/business-screen';
import {
  getMissingListFromConfig,
  goToTrainingAndHighlightMissing,
  isCrucialTrainingComplete,
  updateCrucialTrainingLockUI,
} from './business/readiness';

// Página Configurações: o rascunho vive aqui, a tela (business-screen.tsx) só desenha.
const root = document.getElementById('businessSettingsRoot');
let meta: BusinessMeta = { panelName: '', health: false, activeProfessionalsCount: 0 };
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
        onSave: () => void saveBusinessConfig(),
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

function showBusinessName(name?: string) {
  const badge = document.getElementById('topBusinessNameBadge');
  if (badge && name) badge.textContent = name;
}

async function loadBusinessConfig() {
  try {
    const response = await configApi.business();
    if (!response.ok) throw new Error('Não foi possível carregar os dados do negócio.');
    const data = await response.json();
    config = data.config || { business_name: '' };
    currentConfig.value = data.config || { business_name: '' };
    dirty = false;
    error = '';
    showBusinessName(config?.business_name);
    rebuild();
    updateCrucialTrainingLockUI();
  } catch (err) {
    console.error('Erro ao carregar configurações do negócio:', err);
  }
}

/** Chamado por settings-page.ts com os dados do negócio que não estão no `bot_config`. */
function setBusinessWorkspaceMeta(next: {
  name?: string;
  health?: boolean;
  activeProfessionalsCount?: number;
}) {
  meta = {
    panelName: next.name ?? meta.panelName,
    health: next.health ?? meta.health,
    activeProfessionalsCount: next.activeProfessionalsCount ?? meta.activeProfessionalsCount,
  };
  if (config) rebuild();
}

function focusField(id: string) {
  const target = document.getElementById(id);
  const control = target?.matches('input, button, select, textarea')
    ? target
    : target?.querySelector<HTMLElement>('input:not([type=hidden]), [role="combobox"], textarea');
  (control ?? target)?.focus();
  target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}

async function saveBusinessConfig() {
  if (!draft || saving) return;
  const blocker = soloBlocker(draft, meta);
  const missing = draftMissing(draft);
  if (blocker || missing.length) {
    error = blocker || `Para salvar, falta informar ${joinPt(missing.map((item) => item.label))}.`;
    draw();
    focusField(blocker ? 'wsStepTeam' : missing[0].field);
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
      activeProfessionalsCount: sent.team === 'solo' ? 1 : meta.activeProfessionalsCount,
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
  showBusinessName(config?.business_name);
  showToast('Configurações salvas.', 'emerald');
  // O resto do painel (menu, alertas, Agenda) se atualiza depois; uma falha aqui não desfaz o salvo.
  try {
    await window.loadOnboarding?.();
    await window.loadSidebarWorkspaces?.();
    await agendaHooks.loadProfessionals();
    updateCrucialTrainingLockUI();
  } catch (err) {
    console.error('Erro ao atualizar o painel depois de salvar as configurações:', err);
  }
}

Object.assign(window, {
  getMissingListFromConfig,
  isCrucialTrainingComplete,
  goToTrainingAndHighlightMissing,
  updateCrucialTrainingLockUI,
  setBusinessWorkspaceMeta,
  loadBusinessConfig,
  saveBusinessConfig,
});
