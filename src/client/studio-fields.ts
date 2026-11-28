import { ruleTextLimits as limits, playbookLimits } from '../rules/contract';

const groups = {
  qualification_questions: [
    { key: 'question', title: 'Pergunta de qualificação', limit: limits.short },
  ],
  objections: [
    { key: 'trigger', title: 'Objeção do contato', limit: limits.short },
    { key: 'response', title: 'Resposta sugerida', limit: limits.answer },
  ],
  faq_items: [
    { key: 'question', title: 'Pergunta frequente', limit: limits.short },
    { key: 'answer', title: 'Resposta', limit: limits.answer },
  ],
};
type Group = keyof typeof groups;
type Row = string | Record<string, string>;
export type PlaybookTarget = { id: string; name: string };
let currentTargets: PlaybookTarget[] = [];

function rowInputs(row: { querySelectorAll: HTMLElement['querySelectorAll'] }) {
  return Array.from(row.querySelectorAll('[data-playbook-field]')) as unknown as (
    | HTMLInputElement
    | HTMLTextAreaElement
    | HTMLSelectElement
  )[];
}

function updateRowRequired(row: HTMLElement, required: boolean) {
  const inputs = rowInputs(row);
  const filled =
    required ||
    inputs.some(
      (input) => input.dataset.playbookField !== 'target_id' && Boolean(input.value.trim()),
    );
  for (const input of inputs) input.required = filled && input.dataset.optional !== 'true';
}

function buildTargetSelect(selectedId: string) {
  const label = document.createElement('label');
  label.className = 'pazo-field';
  label.textContent = 'Sobre qual serviço ou produto?';
  const select = document.createElement('select');
  select.dataset.playbookField = 'target_id';
  select.dataset.optional = 'true';
  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = 'Geral / Todos';
  select.append(allOpt);
  for (const target of currentTargets) {
    const opt = document.createElement('option');
    opt.value = target.id;
    opt.textContent = target.name;
    select.append(opt);
  }
  select.value = currentTargets.some((t) => t.id === selectedId) ? selectedId : '';
  label.append(select);
  return label;
}

function addPlaybookRow(section: HTMLElement, key: Group, value?: Row) {
  const list = section.querySelector('[data-playbook-list]') as unknown as HTMLElement;
  const button = section.querySelector('[data-playbook-add]') as unknown as HTMLButtonElement;
  if (list.childElementCount >= playbookLimits[key]) return;
  const row = document.createElement('div');
  row.className = 'pazo-rule-playbook-row space-y-2';
  if (key === 'faq_items' || key === 'objections') {
    const targetId = typeof value === 'string' ? '' : (value?.target_id ?? '');
    if (currentTargets.length >= 2) row.append(buildTargetSelect(targetId));
    else if (targetId) row.dataset.savedTargetId = targetId;
  }
  for (const field of groups[key]) {
    const label = document.createElement('label');
    label.className = 'pazo-field';
    label.textContent = field.title;
    const input =
      field.key === 'url' ? document.createElement('input') : document.createElement('textarea');
    if (input instanceof HTMLInputElement) {
      input.type = 'url';
      input.placeholder = 'https://';
    } else input.rows = field.limit > limits.short ? 2 : 1;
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
  remove.dataset.playbookRemove = '';
  remove.textContent = 'Remover item';
  remove.addEventListener('click', () => {
    row.remove();
    if (!list.childElementCount && section.dataset.required === 'true')
      addPlaybookRow(section, key);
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

export function setPlaybookTargets(root: HTMLElement, targets: PlaybookTarget[]) {
  currentTargets = targets;
  for (const section of Array.from(
    root.querySelectorAll('[data-playbook-group]'),
  ) as unknown as HTMLElement[]) {
    const key = section.dataset.playbookGroup as Group;
    if (key !== 'faq_items' && key !== 'objections') continue;
    for (const row of Array.from(
      section.querySelector('[data-playbook-list]').children,
    ) as unknown as HTMLElement[]) {
      const existing = row.querySelector('[data-playbook-field="target_id"]');
      const currentVal = existing
        ? (existing as unknown as HTMLSelectElement).value
        : (row.dataset.savedTargetId ?? '');
      delete row.dataset.savedTargetId;
      existing?.closest('.pazo-field')?.remove();
      if (currentTargets.length >= 2)
        row.insertBefore(buildTargetSelect(currentVal), row.firstChild);
    }
  }
}

export function loadPlaybook(
  root: HTMLElement,
  config: Partial<Record<Group, Row[]>>,
  targets: PlaybookTarget[] = [],
) {
  currentTargets = targets;
  for (const section of Array.from(
    root.querySelectorAll('[data-playbook-group]'),
  ) as unknown as HTMLElement[]) {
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
  for (const section of Array.from(
    root.querySelectorAll('[data-playbook-group]'),
  ) as unknown as HTMLElement[]) {
    const key = section.dataset.playbookGroup as Group;
    result[key] = Array.from(section.querySelector('[data-playbook-list]').children)
      .map((row) => {
        const fields = rowInputs(row);
        const values = fields.map((field) => field.value.trim());
        if (
          !fields.some(
            (field, index) => field.dataset.playbookField !== 'target_id' && values[index],
          )
        )
          return null;
        return key === 'qualification_questions'
          ? values[0]
          : Object.fromEntries(
              fields
                .map((field, index) => [field.dataset.playbookField, values[index]])
                .filter(([k, v]) => k !== 'target_id' || Boolean(v)),
            );
      })
      .filter(Boolean);
  }
  return result;
}
