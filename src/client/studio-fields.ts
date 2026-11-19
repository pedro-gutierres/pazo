import { playbookLimits, resolveAttendance } from '../channel-config';
import type { BotConfig, ChannelAttendanceConfig } from '../types';

const groups = [
  { key: 'qualification_questions', fields: ['Pergunta de qualificação'] },
  { key: 'objections', fields: ['Objeção do contato', 'Resposta sugerida'] },
  { key: 'faq_items', fields: ['Pergunta frequente', 'Resposta'] },
] as const;

function playbookList(key: string) {
  return (document.querySelector(`[data-playbook-list="${key}"]`) as unknown as HTMLElement | null);
}

function addPlaybookRow(key: keyof typeof playbookLimits, values: readonly string[] = []) {
  const list = playbookList(key);
  const group = groups.find(item => item.key === key);
  if (!list || !group || list.childElementCount >= playbookLimits[key]) return;

  const row = document.createElement('div');
  row.className = 'rounded-xl border border-neutral-500/20 p-3 space-y-2';
  group.fields.forEach((caption, index) => {
    const label = document.createElement('label');
    label.className = 'pazo-field';
    label.textContent = caption;
    const field = document.createElement('textarea');
    field.rows = index === 0 ? 1 : 2;
    field.maxLength = index === 0 ? 300 : 1000;
    field.value = values[index] || '';
    label.append(field);
    row.append(label);
  });

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'pazo-text-button';
  remove.textContent = 'Remover';
  const add = list.parentElement?.querySelector('[data-playbook-add]') as unknown as HTMLButtonElement | null;
  remove.addEventListener('click', () => {
    row.remove();
    if (add) add.disabled = false;
  });
  row.append(remove);
  list.append(row);
  if (add) add.disabled = list.childElementCount >= playbookLimits[key];
  return row.querySelector('textarea');
}

export function loadPlaybook(config: BotConfig) {
  for (const { key } of groups) {
    const list = playbookList(key);
    if (!list) continue;
    list.replaceChildren();
    const add = list.parentElement?.querySelector('[data-playbook-add]') as unknown as HTMLButtonElement | null;
    if (add) add.disabled = false;
  }
  for (const question of config.qualification_questions || []) addPlaybookRow('qualification_questions', [question]);
  for (const item of config.objections || []) addPlaybookRow('objections', [item.trigger, item.response]);
  for (const item of config.faq_items || []) addPlaybookRow('faq_items', [item.question, item.answer]);
}

export function readPlaybook(): Partial<BotConfig> {
  function read(key: keyof typeof playbookLimits) {
    const list = playbookList(key);
    if (!list) return undefined;
    return [...list.children].map(row => {
      const fields = [...row.querySelectorAll('textarea')];
      const values = fields.map(field => field.value.trim());
      if (values.some(Boolean) && values.some(value => !value)) {
        const section = list.closest('details');
        if (section) section.open = true;
        fields[values.indexOf('')].focus();
        throw new Error('Preencha os dois campos ou remova a linha do playbook.');
      }
      return values;
    }).filter(values => values.some(Boolean));
  }
  return {
    qualification_questions: read('qualification_questions')?.map(([question]) => question),
    objections: read('objections')?.map(([trigger, response]) => ({ trigger, response })),
    faq_items: read('faq_items')?.map(([question, answer]) => ({ question, answer })),
  };
}

const objective = (document.getElementById('cfgObjective') as unknown as HTMLSelectElement | null);
const conversion = (document.getElementById('cfgConversionUrl') as unknown as HTMLInputElement | null);
const delay = (document.getElementById('cfgResponseDelay') as unknown as HTMLInputElement | null);
const split = (document.getElementById('cfgSplitMessages') as unknown as HTMLInputElement | null);
const studioTextFields = {
  conversion_url: conversion,
  handoff_rules: (document.getElementById('cfgHandoffRules') as unknown as HTMLTextAreaElement | null),
  advanced_prompt: (document.getElementById('cfgAdvancedPrompt') as unknown as HTMLTextAreaElement | null),
  voice_id: (document.getElementById('cfgVoiceId') as unknown as HTMLInputElement | null),
};

function updateConversionField() {
  if (!conversion) return;
  const needsLink = objective?.value === 'sell_link';
  conversion.disabled = !needsLink;
  conversion.closest('label')?.parentElement?.classList.toggle('hidden', !needsLink);
}

const presets = Array.from(document.querySelectorAll('[data-response-delay]')) as unknown as HTMLButtonElement[];
function updatePresets() {
  for (const button of presets) button.setAttribute('aria-pressed', String(button.dataset.responseDelay === delay?.value));
}

export function loadStudioChannel(config: ChannelAttendanceConfig, agenda: boolean, savedObjective?: ChannelAttendanceConfig['objective']) {
  const resolved = resolveAttendance({ clinic_name: '', channels: { whatsapp: config } }, 'whatsapp', agenda);
  if (objective) {
    const schedule = objective.querySelector('option[value="schedule"]') as unknown as HTMLOptionElement | null;
    if (schedule) schedule.disabled = !agenda;
    objective.options[0].textContent = agenda ? 'Padrão do negócio (agendar horário)' : 'Padrão do negócio (qualificar e transferir)';
    objective.value = savedObjective && (agenda || savedObjective !== 'schedule') ? savedObjective : '';
  }
  for (const [key, field] of Object.entries(studioTextFields)) {
    if (field) field.value = resolved[key as keyof typeof studioTextFields] || '';
  }
  if (delay) delay.value = String(resolved.response_delay_seconds);
  if (split) split.checked = resolved.split_messages;
  updateConversionField();
  updatePresets();
}

export function readStudioChannel() {
  if (!objective || !delay || !split) return {};
  return {
    objective: objective.value || null,
    response_delay_seconds: delay.valueAsNumber,
    split_messages: split.checked,
    ...Object.fromEntries(Object.entries(studioTextFields).map(([key, field]) => [key, field?.value.trim() || null])),
  };
}

for (const { key } of groups) {
  document.querySelector(`[data-playbook-add="${key}"]`)?.addEventListener('click', () => addPlaybookRow(key)?.focus());
}
objective?.addEventListener('change', updateConversionField);
delay?.addEventListener('input', updatePresets);
for (const button of presets) {
  button.addEventListener('click', () => {
    if (delay) delay.value = button.dataset.responseDelay || '90';
    updatePresets();
  });
}
