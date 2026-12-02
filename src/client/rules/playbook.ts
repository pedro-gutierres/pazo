import { h } from 'preact';
import { type TrustedHtml, html } from '../html';
import { mountScreen } from '../components';
import {
  PlaybookGroup,
  type PlaybookKey,
  type PlaybookRow,
  type PlaybookSpec,
  type PlaybookTarget,
  playbookFields,
  targetsApply,
} from './playbook-group';
import { playbookLimits } from '../../rules/contract';

type Row = string | Record<string, string>;
type Group = { spec: PlaybookSpec; container: HTMLElement | null; rows: PlaybookRow[] };

const groups = new Map<PlaybookKey, Group>();
let targets: PlaybookTarget[] = [];
let nextUid = 0;

/** Marca o lugar de uma lista no HTML do formulário; `loadPlaybook` a desenha ali. */
export function playbookSlot(spec: PlaybookSpec): TrustedHtml {
  registerPlaybook(spec);
  return html`<div data-playbook-mount="${spec.key}"></div>`;
}

/** Registra uma lista que um componente desenha com `data-playbook-mount`. */
export function registerPlaybook(spec: PlaybookSpec) {
  groups.set(spec.key, { spec, container: null, rows: [] });
}

function rowElement(group: Group, uid: number) {
  return group.container?.querySelector(
    `[data-playbook-row="${uid}"]`,
  ) as unknown as HTMLElement | null;
}

/** Copia para o estado o que a pessoa já digitou, para o próximo desenho não perder nada. */
function capture(group: Group) {
  for (const row of group.rows) {
    const element = rowElement(group, row.uid);
    if (!element) continue;
    for (const field of Array.from(
      element.querySelectorAll('[data-playbook-field]'),
    ) as unknown as (HTMLTextAreaElement | HTMLSelectElement)[]) {
      if (field.dataset.playbookField === 'target_id') row.targetId = field.value;
      else row.values[field.dataset.playbookField!] = field.value;
    }
    row.filled = Object.values(row.values).some((value) => Boolean(value.trim()));
  }
}

function newRow(key: PlaybookKey, value?: Row): PlaybookRow {
  const values: Record<string, string> = {};
  for (const field of playbookFields[key])
    values[field.key] = typeof value === 'string' ? value : (value?.[field.key] ?? '');
  return {
    uid: ++nextUid,
    values,
    targetId: typeof value === 'string' ? '' : (value?.target_id ?? ''),
    filled: Object.values(values).some((text) => Boolean(text.trim())),
  };
}

function draw(group: Group) {
  if (!group.container?.isConnected) return;
  const { key } = group.spec;
  mountScreen(
    group.container,
    h(PlaybookGroup, {
      spec: group.spec,
      rows: group.rows,
      targets,
      actions: {
        onAdd: () => {
          capture(group);
          if (group.rows.length >= playbookLimits[key]) return;
          const row = newRow(key);
          group.rows.push(row);
          draw(group);
          (
            rowElement(group, row.uid)?.querySelector('[data-playbook-field]') as HTMLElement | null
          )?.focus();
        },
        onRemove: (uid) => {
          capture(group);
          group.rows = group.rows.filter((row) => row.uid !== uid);
          if (!group.rows.length && group.spec.required) group.rows.push(newRow(key));
          draw(group);
          (group.container?.querySelector('[data-playbook-add]') as HTMLElement | null)?.focus();
        },
        onRowInput: (uid) => {
          const row = group.rows.find((item) => item.uid === uid);
          const was = row?.filled;
          capture(group);
          if (row && row.filled !== was) draw(group);
        },
      },
    }),
  );
}

export function loadPlaybook(
  root: HTMLElement,
  config: Partial<Record<PlaybookKey, Row[]>>,
  next: PlaybookTarget[] = [],
) {
  targets = next;
  for (const [key, group] of groups) {
    group.container = root.querySelector(
      `[data-playbook-mount="${key}"]`,
    ) as unknown as HTMLElement | null;
    if (!group.container) {
      groups.delete(key);
      continue;
    }
    group.rows = (config[key] ?? []).map((value) => newRow(key, value));
    if (!group.rows.length && group.spec.required) group.rows.push(newRow(key));
    draw(group);
  }
}

/** Atualiza os itens do catálogo que podem ser o assunto de uma dúvida ou objeção. */
export function setPlaybookTargets(next: PlaybookTarget[]) {
  for (const group of groups.values()) capture(group);
  targets = next;
  for (const group of groups.values()) {
    if (!targetsApply(group.spec.key, targets)) continue;
    for (const row of group.rows)
      if (!targets.some((target) => target.id === row.targetId)) row.targetId = '';
  }
  for (const group of groups.values()) draw(group);
}

export function readPlaybook(root: HTMLElement) {
  const result: Partial<Record<PlaybookKey, Row[]>> = {};
  for (const section of Array.from(
    root.querySelectorAll('[data-playbook-group]'),
  ) as unknown as HTMLElement[]) {
    const key = section.dataset.playbookGroup as PlaybookKey;
    result[key] = Array.from(section.querySelector('[data-playbook-list]').children)
      .map((row) => {
        const fields = Array.from(row.querySelectorAll('[data-playbook-field]')) as unknown as (
          | HTMLTextAreaElement
          | HTMLSelectElement
        )[];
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
                .filter(([name, value]) => name !== 'target_id' || Boolean(value)),
            );
      })
      .filter(Boolean);
  }
  return result;
}
