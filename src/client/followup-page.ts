import { button, el, field, localDate, select, workspaceApi, type Stage } from './crm-widgets';
import { showToast } from './core/feedback';
import type { FollowupMode, TemplateVariable } from '../crm/followup-contract';
import type { FollowupTemplate } from '../crm/followup-whatsapp';

type Step = {
  enabled: boolean;
  delay_minutes: number;
  message_mode: FollowupMode;
  message_body: string | null;
  template_name: string | null;
  template_language: string | null;
  template_params: TemplateVariable[];
  active_hours_start: string;
  active_hours_end: string;
  active_days: number[];
  allowed_stage_ids: string[];
};
type Config = { steps: Step[]; stages: Stage[] };
type AuditEntry = {
  contact_name: string | null;
  conversation_id: string;
  step_position: number;
  next_attempt_at: number;
  scheduled_for: number;
  updated_at: number;
  status: 'pending' | 'processing' | 'sent' | 'failed' | 'canceled';
  last_error: string | null;
  cancel_reason: string | null;
  attempts: number;
};
const form = document.getElementById('followupConfigForm') as HTMLFormElement | null;
const rows = document.getElementById('followupSteps');
const status = document.getElementById('followupStatus');
const moduleToggle = document.getElementById('followupModuleToggle') as HTMLInputElement | null;
const workspaceContent = document.getElementById('followupWorkspaceContent');
const base = '/api/workspace/followup';
const week = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const delayUnits = {
  minutes: { label: 'minutos', factor: 1, max: 43200 },
  hours: { label: 'horas', factor: 60, max: 720 },
  days: { label: 'dias', factor: 1440, max: 30 },
} as const;
type DelayUnit = keyof typeof delayUnits;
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

function templateKey(name: string | null, language: string | null) {
  return name && language ? JSON.stringify([name, language]) : '';
}

function naturalDelayUnit(delayMinutes: number): DelayUnit {
  if (delayMinutes % 1440 === 0) return 'days';
  if (delayMinutes % 60 === 0) return 'hours';
  return 'minutes';
}

function isDelayUnit(value: string): value is DelayUnit {
  return Object.hasOwn(delayUnits, value);
}

function renderTemplates(step: Step, area: HTMLElement) {
  area.replaceChildren();
  const key = templateKey(step.template_name, step.template_language);
  const options = [
    { value: '', label: 'Selecione um modelo aprovado' },
    { value: key, label: (step.template_name || '') + ' · ' + (step.template_language || '') },
  ];
  if (!key || templates?.some((item) => templateKey(item.name, item.language) === key))
    options.pop();
  for (const item of templates ?? [])
    options.push({
      value: templateKey(item.name, item.language),
      label: item.name + ' · ' + item.language + (item.compatible ? '' : ' · incompatível'),
    });
  const control = select(options, key);
  for (const option of [...control.options]) {
    const template = templates?.find(
      (item) => templateKey(item.name, item.language) === option.value,
    );
    if (template && !template.compatible) option.disabled = true;
  }
  control.required = true;
  area.append(field('Modelo aprovado pela Meta', control));
  control.addEventListener('change', () => {
    const template = templates?.find(
      (item) => templateKey(item.name, item.language) === control.value,
    );
    step.template_name = template?.name ?? null;
    step.template_language = template?.language ?? null;
    step.template_params = (template?.slots ?? []).map((slot) => ({
      ...slot,
      source: 'contact_name',
      fallback: '',
    }));
    renderTemplates(step, area);
  });
  const current = templates?.find((item) => templateKey(item.name, item.language) === key);
  if (current) area.append(el('p', current.preview, 'pazo-field-hint'));
  else if (!templates)
    area.append(
      el(
        'p',
        'Clique em "Carregar modelos aprovados pela Meta" para alterar a seleção.',
        'pazo-field-hint',
      ),
    );
  for (const param of step.template_params) {
    const row = el('div', undefined, 'crm-filters');
    const source = select(
      [
        { value: 'contact_name', label: 'Nome do contato' },
        { value: 'business_name', label: 'Nome do negócio' },
        { value: 'fixed', label: 'Texto fixo' },
      ],
      param.source,
    );
    source.addEventListener('change', () => {
      param.source = source.value as TemplateVariable['source'];
    });
    const fallback = el('input');
    fallback.maxLength = 150;
    fallback.required = true;
    fallback.value = param.fallback;
    fallback.addEventListener('input', () => {
      param.fallback = fallback.value;
    });
    row.append(
      field(
        (param.component === 'header' ? 'Cabeçalho' : 'Corpo') + ' {{' + param.position + '}}',
        source,
      ),
      field('Texto fixo ou alternativo', fallback),
    );
    area.append(row);
  }
}

function draw() {
  if (!config || !rows) return;
  rows.replaceChildren();
  document.getElementById('followupAddStep')!.disabled = config.steps.length >= 5;
  if (!config.steps.length)
    rows.append(el('p', 'Nenhum passo configurado ainda.', 'pazo-field-hint'));
  for (const [index, step] of config.steps.entries()) {
    const section = el('section', undefined, 'crm-card');
    section.append(el('h3', 'Passo ' + (index + 1), 'font-bold'));
    const general = el('div', undefined, 'crm-filters');
    const enabled = el('input');
    enabled.type = 'checkbox';
    enabled.checked = step.enabled;
    enabled.addEventListener('change', () => {
      step.enabled = enabled.checked;
    });
    const delay = el('input');
    delay.type = 'number';
    delay.min = '1';
    delay.step = '1';
    delay.required = true;
    const unitName = naturalDelayUnit(step.delay_minutes);
    const selectedUnit = delayUnits[unitName];
    delay.max = String(selectedUnit.max);
    delay.value = String(step.delay_minutes / selectedUnit.factor);
    const unit = select(
      Object.entries(delayUnits).map(([value, item]) => ({
        value,
        label: item.label,
      })),
      unitName,
    );
    const updateDelay = () => {
      if (!isDelayUnit(unit.value)) throw new Error('Unidade de tempo inválida.');
      const selected = delayUnits[unit.value];
      delay.max = String(selected.max);
      step.delay_minutes = Math.max(
        1,
        Math.min(43200, Math.round(Number(delay.value) * selected.factor)),
      );
    };
    delay.addEventListener('input', updateDelay);
    unit.addEventListener('change', updateDelay);
    const mode = select(
      [
        { value: 'fixed', label: 'Texto fixo · dentro de 24h' },
        { value: 'ai_contextual', label: 'Texto da IA · dentro de 24h' },
        { value: 'meta_template', label: 'Modelo aprovado da Meta · após 24h' },
      ],
      step.message_mode,
    );
    mode.addEventListener('change', () => {
      step.message_mode = mode.value as FollowupMode;
      draw();
    });
    general.append(
      field('Ativo', enabled),
      field('Aguardar', delay),
      field('Unidade', unit),
      field('Tipo de envio', mode),
    );
    section.append(general);
    if (step.message_mode === 'meta_template') {
      const parameters = el('div', undefined, 'space-y-2');
      renderTemplates(step, parameters);
      section.append(parameters);
    } else {
      const body = el('textarea');
      body.required = true;
      body.rows = 3;
      body.maxLength = step.message_mode === 'fixed' ? 1000 : 400;
      body.value = step.message_body ?? '';
      body.addEventListener('input', () => {
        step.message_body = body.value;
      });
      section.append(
        field(
          step.message_mode === 'fixed'
            ? 'Mensagem (use {{nome}} para o nome do contato e {{negocio}} para o nome do negócio)'
            : 'Instrução breve para a IA',
          body,
        ),
      );
    }
    const hours = el('div', undefined, 'crm-filters');
    for (const [label, key] of [
      ['Enviar a partir de', 'active_hours_start'],
      ['Enviar até', 'active_hours_end'],
    ] as const) {
      const input = el('input');
      input.type = 'time';
      input.required = true;
      input.value = step[key];
      input.addEventListener('input', () => {
        step[key] = input.value;
      });
      hours.append(field(label, input));
    }
    const days = el('fieldset', undefined, 'flex flex-wrap gap-2');
    days.append(el('legend', 'Dias de envio', 'pazo-field-hint'));
    week.forEach((name, day) => {
      const control = el('input');
      control.type = 'checkbox';
      control.checked = step.active_days.includes(day);
      control.addEventListener('change', () => {
        step.active_days = control.checked
          ? [...step.active_days, day]
          : step.active_days.filter((item) => item !== day);
      });
      const container = el('label', name, 'crm-chip');
      container.insertBefore(control, container.firstChild);
      days.append(container);
    });
    const stages = el('fieldset', undefined, 'flex flex-wrap gap-2');
    stages.append(
      el('legend', 'Estágios elegíveis (sem seleção: todos os abertos)', 'pazo-field-hint'),
    );
    for (const stage of config.stages) {
      const control = el('input');
      control.type = 'checkbox';
      control.checked = step.allowed_stage_ids.includes(stage.id);
      control.addEventListener('change', () => {
        step.allowed_stage_ids = control.checked
          ? [...step.allowed_stage_ids, stage.id]
          : step.allowed_stage_ids.filter((id) => id !== stage.id);
      });
      const container = el('label', stage.name, 'crm-chip');
      container.insertBefore(control, container.firstChild);
      stages.append(container);
    }
    const move = (offset: number) => {
      const items = config!.steps;
      const next = index + offset;
      if (next < 0 || next >= items.length) return;
      [items[index], items[next]] = [items[next], items[index]];
      draw();
    };
    const actions = el('div', undefined, 'flex flex-wrap gap-2');
    const up = button('Subir', () => move(-1));
    up.disabled = index === 0;
    const down = button('Descer', () => move(1));
    down.disabled = index === config.steps.length - 1;
    actions.append(
      up,
      down,
      button('Remover passo', () => {
        config!.steps.splice(index, 1);
        draw();
      }),
    );
    section.append(hours, days, stages, actions);
    rows.append(section);
  }
}

const outcomes = {
  pending: 'Pendente',
  processing: 'Processando',
  sent: 'Enviado',
  failed: 'Falhou',
  canceled: 'Cancelado',
};
const reasons: Record<string, string> = {
  contact_replied: 'Contato respondeu',
  opt_out: 'Descadastro',
  ai_paused: 'IA pausada',
  followup_paused: 'Follow-up pausado',
  configuration_changed: 'Sequência alterada',
  module_disabled: 'Módulo desativado',
  outside_24h_window: 'Fora da janela de envio',
  workspace_paused: 'Atendimento pausado',
  stage_ineligible: 'Estágio inelegível',
  delivery_uncertain: 'Envio sem confirmação',
  history_cleared: 'Histórico limpo',
  template_unavailable: 'Modelo aprovado indisponível',
  response_quota: 'Limite de respostas do plano atingido',
  workspace_response_quota: 'Limite de respostas deste workspace atingido',
  ai_unavailable: 'IA temporariamente indisponível',
  meta_131047: 'Janela de envio do WhatsApp encerrada',
  preparation_failed: 'Não foi possível preparar a mensagem',
  conversation_ineligible: 'Conversa inelegível',
  account_changed: 'Conta WhatsApp alterada',
};
async function loadAudit() {
  const root = document.getElementById('followupAudit');
  if (!root) return;
  try {
    const data = await workspaceApi<{ upcoming: AuditEntry[]; recent: AuditEntry[] }>(
      base + '/jobs',
    );
    const sections = [
      ['Próximos disparos', data.upcoming],
      ['Últimas execuções', data.recent],
    ] as const;
    root.replaceChildren();
    for (const [label, entries] of sections) {
      const items = el('section', undefined, 'space-y-2');
      items.append(el('h3', label, 'font-bold'));
      if (!entries.length) items.append(el('p', 'Nenhum registro.', 'pazo-field-hint'));
      for (const entry of entries) {
        const row = el('div', undefined, 'crm-card');
        const due =
          entry.status === 'pending' || entry.status === 'processing'
            ? entry.next_attempt_at
            : entry.updated_at;
        const reason = entry.last_error || entry.cancel_reason;
        row.append(
          el('strong', entry.contact_name || 'Contato'),
          el('span', outcomes[entry.status], 'crm-chip'),
          el(
            'p',
            localDate(due) +
              ' · Passo ' +
              (entry.step_position + 1) +
              ' · ' +
              entry.attempts +
              ' tentativa(s)',
            'pazo-field-hint',
          ),
        );
        if (reason)
          row.append(el('p', reasons[reason] ?? 'Motivo indisponível', 'pazo-field-hint'));
        items.append(row);
      }
      root.append(items);
    }
  } catch (error) {
    root.textContent = error instanceof Error ? error.message : 'Falha ao carregar o histórico.';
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
