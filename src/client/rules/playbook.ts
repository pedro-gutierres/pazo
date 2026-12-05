import { type ComponentChild, h } from 'preact';
import { type TrustedHtml, html } from '../ui/html';
import { mountScreen } from '../components';
import {
  PlaybookGroup,
  type PlaybookGroupRefs,
  type PlaybookKey,
  type PlaybookRow,
  type PlaybookSpec,
  type PlaybookTarget,
  playbookFields,
  targetsApply,
} from './playbook-group';
import { playbookLimits } from '../../rules/contract';

type Row = string | Record<string, string>;
type Group = {
  spec: PlaybookSpec;
  container: HTMLElement | null;
  rows: PlaybookRow[];
  refs: PlaybookGroupRefs;
};

const groups = new Map<PlaybookKey, Group>();
let targets: PlaybookTarget[] = [];
let nextUid = 0;
let renderer: (() => void) | null = null;
let onMutate: (() => void) | null = null;

/** Conecta o playbook ao desenho unificado do editor Preact, sem raízes aninhadas. */
export function setPlaybookRenderer(next: (() => void) | null, mutate?: (() => void) | null) {
  renderer = next;
  onMutate = mutate ?? null;
}

/** Remove grupos anteriores ao limpar ou reconstruir os campos do editor. */
export function clearPlaybooks() {
  groups.clear();
}

/** Marca o lugar de uma lista no HTML do formulário; `loadPlaybook` a desenha ali. */
export function playbookSlot(spec: PlaybookSpec): TrustedHtml {
  registerPlaybook(spec);
  return html`<div data-playbook-mount="${spec.key}"></div>`;
}

/** Registra uma lista que um componente desenha com `data-playbook-mount`. */
export function registerPlaybook(spec: PlaybookSpec) {
  groups.set(spec.key, {
    spec,
    container: null,
    rows: [],
    refs: { addButton: null, rowFields: new Map() },
  });
}

/** Copia para o estado o que a pessoa já digitou, para o próximo desenho não perder nada. */
function capture(group: Group) {
  for (const row of group.rows) {
    const fields = group.refs.rowFields.get(row.uid);
    if (!fields) continue;
    for (const [key, field] of fields) {
      if (!field.isConnected) continue;
      if (key === 'target_id')
        row.targetId = targets.some((target) => target.id === field.value) ? field.value : '';
      else row.values[key] = field.value;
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

function buildGroupVNode(group: Group): ComponentChild {
  const { key } = group.spec;
  return h(PlaybookGroup, {
    spec: group.spec,
    rows: group.rows,
    targets,
    refs: group.refs,
    actions: {
      onAdd: () => {
        capture(group);
        if (group.rows.length >= playbookLimits[key]) return;
        onMutate?.();
        const row = newRow(key);
        group.rows.push(row);
        draw(group);
        const fieldMap = group.refs.rowFields.get(row.uid);
        const firstKey = playbookFields[key][0]?.key;
        const focusTarget =
          (targetsApply(key, targets) ? fieldMap?.get('target_id') : undefined) ??
          (firstKey ? fieldMap?.get(firstKey) : undefined);
        focusTarget?.focus();
      },
      onRemove: (uid) => {
        capture(group);
        onMutate?.();
        group.rows = group.rows.filter((row) => row.uid !== uid);
        if (!group.rows.length && group.spec.required) group.rows.push(newRow(key));
        draw(group);
        group.refs.addButton?.focus();
      },
      onRowInput: (uid) => {
        const row = group.rows.find((item) => item.uid === uid);
        const was = row?.filled;
        capture(group);
        if (row && row.filled !== was) draw(group);
      },
    },
  });
}

/** Retorna o componente Preact da lista registrada, para renderização integrada. */
export function renderPlaybookGroup(key: PlaybookKey): ComponentChild {
  const group = groups.get(key);
  if (!group) return null;
  capture(group);
  return buildGroupVNode(group);
}

function draw(group: Group) {
  if (renderer) {
    renderer();
    return;
  }
  if (!group.container?.isConnected) return;
  mountScreen(group.container, buildGroupVNode(group));
}

export function loadPlaybook(
  root: HTMLElement | null,
  config: Partial<Record<PlaybookKey, Row[]>>,
  next: PlaybookTarget[] = [],
) {
  targets = next;
  for (const [key, group] of groups) {
    if (!renderer) {
      group.container = root?.querySelector(
        `[data-playbook-mount="${key}"]`,
      ) as unknown as HTMLElement | null;
      if (!group.container) {
        groups.delete(key);
        continue;
      }
    }
    group.refs.rowFields.clear();
    group.rows = (config[key] ?? []).map((value) => newRow(key, value));
    if (!group.rows.length && group.spec.required) group.rows.push(newRow(key));
    if (!renderer) draw(group);
  }
  if (renderer) renderer();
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
  if (renderer) renderer();
  else for (const group of groups.values()) draw(group);
}

export function readPlaybook(root: HTMLElement) {
  const result: Partial<Record<PlaybookKey, Row[]>> = {};
  for (const [key, group] of groups) {
    const anchor = renderer ? group.refs.addButton : group.container;
    if (!anchor?.isConnected || !root.contains(anchor)) continue;
    capture(group);
    const withTargets = targetsApply(key, targets);
    result[key] = group.rows
      .map((row) => {
        const hasText = playbookFields[key].some((field) =>
          Boolean((row.values[field.key] ?? '').trim()),
        );
        if (!hasText) return null;
        if (key === 'qualification_questions') return (row.values.question ?? '').trim();
        const entry: Record<string, string> = {};
        if (withTargets && row.targetId.trim()) entry.target_id = row.targetId.trim();
        for (const field of playbookFields[key])
          entry[field.key] = (row.values[field.key] ?? '').trim();
        return entry;
      })
      .filter((item): item is Row => item !== null);
  }
  return result;
}
