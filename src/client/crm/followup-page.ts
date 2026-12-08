import type { GrowthAddonId } from '../../shared/vertical-contract';
import { dashboardMounts } from '../dashboard/mounts';
import { syncWorkspaceGatingUI } from '../core/workspace-permissions';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { apiFetch } from '../core/fetch';
import { currentAccess } from '../core/state';
import { h } from 'preact';
import type { FollowupTemplate } from '../../crm/followup-contract';
import { mountScreen } from '../components';
import { showToast } from '../core/feedback';
import { registerScreen } from '../core/screens';
import { type Stage, workspaceApi } from './crm-shared';
import {
  type AuditEntry,
  FollowupScreen,
  type FollowupScreenActions,
  type FollowupScreenState,
  type FollowupStep as Step,
} from './followup-screen';

type Config = { steps: Step[]; stages: Stage[] };
const base = '/api/workspace/followup';

const state: FollowupScreenState = {
  enabled: false,
  toggling: false,
  config: null,
  templates: undefined,
  loadingTemplates: false,
  saving: false,
  status: '',
  audit: null,
};

let generation = 0;
const emptyStep = (): Step => ({
  enabled: true,
  delay_minutes: 120,
  message_mode: 'fixed',
  message_body: '',
  template_name: null,
  template_language: null,
  template_params: [],
  active_hours_start: '09:00',
  active_hours_end: '18:00',
  active_days: [1, 2, 3, 4, 5],
  allowed_stage_ids: [],
});

const stepKeys = new WeakMap<Step, string>();
let stepSeq = 0;
const keyOf = (step: Step) => {
  if (!stepKeys.has(step)) stepKeys.set(step, String(++stepSeq));
  return stepKeys.get(step)!;
};

function draw() {
  const root = dashboardMounts.followupRoot;
  if (root) mountScreen(root, h(FollowupScreen, { state: { ...state }, actions }));
}

function update(changes: Partial<FollowupScreenState>) {
  Object.assign(state, changes);
  draw();
}

async function loadAudit() {
  try {
    const data = await workspaceApi<{
      upcoming: AuditEntry[];
      upcoming_total: number;
      recent: AuditEntry[];
      recent_total: number;
    }>(base + '/jobs');
    update({
      audit: {
        upcoming: data.upcoming,
        upcomingTotal: data.upcoming_total,
        recent: data.recent,
        recentTotal: data.recent_total,
      },
    });
  } catch (error) {
    update({
      audit: {
        upcoming: [],
        recent: [],
        error: error instanceof Error ? error.message : 'Falha ao carregar o histórico.',
      },
    });
  }
}

export async function loadFollowupView() {
  const enabled = currentAccess.value?.modules?.followup === true;
  const current = ++generation;
  if (!enabled) {
    update({ enabled: false, status: '' });
    return;
  }
  update({ enabled: true, status: 'Carregando follow-up…' });
  try {
    const value = await workspaceApi<Config>(base + '/config');
    if (current !== generation) return;
    update({ config: value, status: '' });
  } catch (error) {
    if (current === generation)
      update({ status: error instanceof Error ? error.message : 'Falha ao carregar.' });
  }
  await loadAudit();
}

/** Ferramentas de crescimento do negócio com o Follow-up ligado ou desligado. */
function followupAddons(enabled: boolean): GrowthAddonId[] {
  const others = (currentAccess.value?.addons ?? []).filter((addon) => addon !== 'followup');
  return enabled ? [...others, 'followup' as const] : others;
}

async function toggleModule(enabled: boolean) {
  update({ enabled, toggling: true });
  try {
    const response = await apiFetch('/api/workspace/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ addons: followupAddons(enabled) }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Não foi possível atualizar o Follow-up.');
    if (currentAccess.value) {
      currentAccess.value.addons = followupAddons(enabled);
      if (currentAccess.value.modules) currentAccess.value.modules.followup = enabled;
    }
    await loadOnboarding();
    syncWorkspaceGatingUI();
    await loadFollowupView();
    showToast(
      enabled ? 'Follow-up ativado neste negócio.' : 'Follow-up desativado neste negócio.',
      'emerald',
    );
  } catch (error) {
    update({ enabled: !enabled });
    showToast(
      error instanceof Error ? error.message : 'Não foi possível atualizar o Follow-up.',
      'rose',
    );
  } finally {
    update({ toggling: false });
  }
}

async function loadTemplates() {
  if (state.loadingTemplates) return;
  update({ loadingTemplates: true, status: 'Carregando modelos aprovados…' });
  try {
    const data = await workspaceApi<{ templates: FollowupTemplate[] }>(base + '/templates');
    update({
      templates: data.templates,
      status: data.templates.length
        ? 'Modelos aprovados carregados.'
        : 'Nenhum modelo aprovado encontrado nesta conta do WhatsApp.',
    });
  } catch (error) {
    update({
      status:
        error instanceof Error ? error.message : 'Não foi possível consultar os modelos aprovados.',
    });
  } finally {
    update({ loadingTemplates: false });
  }
}

async function saveConfig() {
  if (!state.config || state.saving) return;
  update({ saving: true });
  try {
    const saved = await workspaceApi<Config>(base + '/config', 'PUT', {
      steps: state.config.steps.map((step) => ({
        ...step,
        window_mode: step.message_mode === 'meta_template' ? 'template_after_24h' : 'within_24h',
      })),
    });
    update({ config: saved, status: 'Sequência de follow-up salva.' });
    await loadAudit();
  } catch (error) {
    update({ status: error instanceof Error ? error.message : 'Falha ao salvar.' });
  } finally {
    update({ saving: false });
  }
}

const actions: FollowupScreenActions = {
  onToggleModule: (enabled) => void toggleModule(enabled),
  onAddStep: () => {
    if (state.config && state.config.steps.length < 5) {
      state.config.steps.push(emptyStep());
      draw();
    }
  },
  onLoadTemplates: () => void loadTemplates(),
  onSave: () => void saveConfig(),
  onRefreshAudit: () => void loadAudit(),
  onChange: draw,
  keyOf,
};

registerScreen('followup', loadFollowupView);
draw();
