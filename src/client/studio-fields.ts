import { funnelTextLimits as limits, playbookLimits } from '../funnel-contract';
import type { ChannelAttendanceConfig } from '../types';

const groups = {
  qualification_questions: [{ key: 'question', title: 'Pergunta de qualificação', limit: limits.short }],
  objections: [
    { key: 'trigger', title: 'Objeção do contato', limit: limits.short },
    { key: 'response', title: 'Resposta sugerida', limit: limits.answer },
  ],
  faq_items: [
    { key: 'question', title: 'Pergunta frequente', limit: limits.short },
    { key: 'answer', title: 'Resposta', limit: limits.answer },
  ],
  conversion_offers: [
    { key: 'name', title: 'Nome do produto ou plano', limit: limits.name },
    { key: 'url', title: 'Link de pagamento', limit: limits.url },
    { key: 'guidance', title: 'Quando enviar (opcional)', limit: limits.guidance, optional: true },
  ],
};
type Group = keyof typeof groups;
type Row = string | Record<string, string>;

function rowInputs(row: { querySelectorAll: HTMLElement['querySelectorAll'] }) {
  return Array.from(row.querySelectorAll('[data-playbook-field]')) as unknown as (HTMLInputElement | HTMLTextAreaElement)[];
}

function updateRowRequired(row: HTMLElement, required: boolean) {
  const inputs = rowInputs(row);
  const filled = required || inputs.some(input => Boolean(input.value.trim()));
  for (const input of inputs) input.required = filled && input.dataset.optional !== 'true';
}

function addPlaybookRow(section: HTMLElement, key: Group, value?: Row) {
  const list = section.querySelector('[data-playbook-list]') as unknown as HTMLElement;
  const button = section.querySelector('[data-playbook-add]') as unknown as HTMLButtonElement;
  if (list.childElementCount >= playbookLimits[key]) return;
  const row = document.createElement('div');
  row.className = 'rounded-xl border border-neutral-500/20 p-3 space-y-2';
  for (const field of groups[key]) {
    const label = document.createElement('label');
    label.className = 'pazo-field';
    label.textContent = field.title;
    const input = field.key === 'url' ? document.createElement('input') : document.createElement('textarea');
    if (input instanceof HTMLInputElement) { input.type = 'url'; input.placeholder = 'https://'; }
    else input.rows = field.limit > limits.short ? 2 : 1;
    input.maxLength = field.limit;
    input.dataset.playbookField = field.key;
    input.dataset.optional = String('optional' in field);
    input.value = typeof value === 'string' ? value : value?.[field.key] || '';
    label.append(input);
    row.append(label);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'pazo-text-button';
  remove.textContent = 'Remover item';
  remove.addEventListener('click', () => {
    row.remove();
    if (!list.childElementCount && section.dataset.required === 'true') addPlaybookRow(section, key);
    button.disabled = false;
    button.focus();
  });
  row.append(remove);
  list.append(row);
  const update = () => updateRowRequired(row, section.dataset.required === 'true');
  row.addEventListener('input', update);
  update();
  button.disabled = list.childElementCount >= playbookLimits[key];
  return rowInputs(row)[0];
}

export function loadPlaybook(root: HTMLElement, config: Partial<Record<Group, Row[]>>) {
  for (const section of Array.from(root.querySelectorAll('[data-playbook-group]')) as unknown as HTMLElement[]) {
    const key = section.dataset.playbookGroup as Group;
    const list = section.querySelector('[data-playbook-list]') as unknown as HTMLElement;
    const button = section.querySelector('[data-playbook-add]') as unknown as HTMLButtonElement;
    list.replaceChildren();
    button.disabled = false;
    const values = config[key] || [];
    for (const row of values) addPlaybookRow(section, key, row);
    if (!values.length && section.dataset.required === 'true') addPlaybookRow(section, key);
    button.onclick = () => addPlaybookRow(section, key)?.focus();
  }
}

export function readPlaybook(root: HTMLElement) {
  const result: Partial<Record<Group, Row[]>> = {};
  for (const section of Array.from(root.querySelectorAll('[data-playbook-group]')) as unknown as HTMLElement[]) {
    const key = section.dataset.playbookGroup as Group;
    result[key] = Array.from(section.querySelector('[data-playbook-list]').children).map(row => {
      const fields = rowInputs(row);
      const values = fields.map(field => field.value.trim());
      if (!values.some(Boolean)) return null;
      return key === 'qualification_questions' ? values[0] : Object.fromEntries(fields.map((field, index) => [field.dataset.playbookField, values[index]]));
    }).filter(Boolean);
  }
  return result;
}

const delay = document.getElementById('cfgResponseDelay') as HTMLInputElement;
const split = document.getElementById('cfgSplitMessages') as HTMLInputElement;
const studioTextFields = {
  advanced_prompt: document.getElementById('cfgAdvancedPrompt') as HTMLTextAreaElement,
  voice_id: document.getElementById('cfgVoiceId') as HTMLInputElement,
};
const presets = Array.from(document.querySelectorAll('[data-response-delay]')) as unknown as HTMLButtonElement[];

function updatePresets() {
  for (const button of presets) button.setAttribute('aria-pressed', String(button.dataset.responseDelay === delay?.value));
}

export function loadStudioChannel(config: ChannelAttendanceConfig) {
  for (const [key, field] of Object.entries(studioTextFields)) {
    if (field) field.value = config[key as keyof typeof studioTextFields] || '';
  }
  if (delay) delay.value = String(config.response_delay_seconds ?? 90);
  if (split) split.checked = config.split_messages === true;
  updatePresets();
}

export function readStudioChannel() {
  if (!delay || !split) return {};
  return {
    response_delay_seconds: delay.valueAsNumber,
    split_messages: split.checked,
    ...Object.fromEntries(Object.entries(studioTextFields).map(([key, field]) => [key, field?.value.trim() || null])),
  };
}

export function bindStudioChannelFields() {
  delay?.addEventListener('input', updatePresets);
  for (const button of presets) {
    button.addEventListener('click', () => {
      if (delay) delay.value = button.dataset.responseDelay || '90';
      updatePresets();
    });
  }
}
