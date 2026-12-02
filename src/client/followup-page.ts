import { h } from 'preact';
import { workspaceApi, type Stage } from './crm/crm-shared';
import { showToast } from './core/feedback';
import type { FollowupTemplate } from '../crm/followup-whatsapp';
import { mountScreen } from './components';
import {
  type AuditEntry,
  FollowupAudit,
  FollowupSteps,
  type FollowupStep as Step,
} from './crm/followup-screen';

type Config = { steps: Step[]; stages: Stage[] };
const form = document.getElementById('followupConfigForm') as HTMLFormElement | null;
const rows = document.getElementById('followupSteps');
const status = document.getElementById('followupStatus');
const moduleToggle = document.getElementById('followupModuleToggle') as HTMLInputElement | null;
const workspaceContent = document.getElementById('followupWorkspaceContent');
const base = '/api/workspace/followup';
let templates: FollowupTemplate[] | undefined;
let config: Config | undefined;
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
  if (!config || !rows) return;
  (document.getElementById('followupAddStep') as HTMLButtonElement).disabled =
    config.steps.length >= 5;
  mountScreen(
    rows,
    h(FollowupSteps, {
      steps: config.steps,
      stages: config.stages,
      templates,
      keyOf,
      onChange: draw,
    }),
  );
}

async function loadAudit() {
  const root = document.getElementById('followupAudit');
  if (!root) return;
  try {
    const data = await workspaceApi<{ upcoming: AuditEntry[]; recent: AuditEntry[] }>(
      base + '/jobs',
    );
    mountScreen(root, h(FollowupAudit, { upcoming: data.upcoming, recent: data.recent }));
  } catch (error) {
    mountScreen(
      root,
      h(FollowupAudit, {
        upcoming: [],
        recent: [],
        error: error instanceof Error ? error.message : 'Falha ao carregar o histórico.',
      }),
    );
  }
}

function syncFollowupModuleUI() {
  const enabled = currentAccess?.modules?.followup === true;
  if (moduleToggle) moduleToggle.checked = enabled;
  if (workspaceContent) workspaceContent.hidden = !enabled;
}

async function loadFollowupView() {
  syncFollowupModuleUI();
  if (!status) return;
  const current = ++generation;
  if (currentAccess?.modules?.followup !== true) {
    status.textContent = '';
    return;
  }
  status.textContent = 'Carregando follow-up…';
  try {
    const value = await workspaceApi<Config>(base + '/config');
    if (current !== generation) return;
    config = value;
    draw();
    status.textContent = '';
  } catch (error) {
    if (current === generation)
      status.textContent = error instanceof Error ? error.message : 'Falha ao carregar.';
  }
  await loadAudit();
}
moduleToggle?.addEventListener('change', async () => {
  const enabled = moduleToggle.checked;
  moduleToggle.disabled = true;
  try {
    const response = await fetch('/api/workspace/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ modules: { followup: enabled } }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Não foi possível atualizar o Follow-up.');
    if (currentAccess?.modules) currentAccess.modules.followup = enabled;
    await window.loadOnboarding?.();
    window.syncWorkspaceGatingUI?.();
    await loadFollowupView();
    showToast(
      enabled ? 'Follow-up ativado neste workspace.' : 'Follow-up desativado neste workspace.',
      'emerald',
    );
  } catch (error) {
    moduleToggle.checked = !enabled;
    showToast(
      error instanceof Error ? error.message : 'Não foi possível atualizar o Follow-up.',
      'rose',
    );
  } finally {
    moduleToggle.disabled = false;
  }
});
document.getElementById('followupAddStep')?.addEventListener('click', () => {
  if (config && config.steps.length < 5) {
    config.steps.push(emptyStep());
    draw();
  }
});
document.getElementById('followupLoadTemplates')?.addEventListener('click', async (event) => {
  const control = event.currentTarget as HTMLButtonElement;
  if (control.disabled || !status) return;
  control.disabled = true;
  status.textContent = 'Carregando modelos aprovados…';
  try {
    const data = await workspaceApi<{ templates: FollowupTemplate[] }>(base + '/templates');
    templates = data.templates;
    draw();
    status.textContent = templates.length
      ? 'Modelos aprovados carregados.'
      : 'Nenhum modelo aprovado encontrado nesta conta do WhatsApp.';
  } catch (error) {
    status.textContent =
      error instanceof Error ? error.message : 'Não foi possível consultar os modelos aprovados.';
  } finally {
    control.disabled = false;
  }
});
document.getElementById('followupRefresh')?.addEventListener('click', () => void loadAudit());
form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!config || !status) return;
  const submit = (event as SubmitEvent).submitter as HTMLButtonElement | null;
  if (submit?.disabled) return;
  if (submit) submit.disabled = true;
  try {
    config = await workspaceApi<Config>(base + '/config', 'PUT', {
      steps: config.steps.map((step) => ({
        ...step,
        window_mode: step.message_mode === 'meta_template' ? 'template_after_24h' : 'within_24h',
      })),
    });
    draw();
    status.textContent = 'Sequência de follow-up salva.';
    await loadAudit();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Falha ao salvar.';
  } finally {
    if (submit) submit.disabled = false;
  }
});
Object.assign(window, { loadFollowupView });
