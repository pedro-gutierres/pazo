import { h } from 'preact';
import type { ListedRule } from '../../rules/contract';
import { mountScreen } from '../components';
import { type DirectoryActions, type DirectoryState, RuleDirectory } from './rule-directory';

const container = document.getElementById('ruleDirectory');
let state: DirectoryState = { rules: [], status: '' };
let actions: DirectoryActions | undefined;

function draw() {
  if (container && actions) mountScreen(container, h(RuleDirectory, { state, actions }));
}

/** Liga a lista às ações da tela de regras e desenha o estado atual. */
export function initRuleDirectory(next: DirectoryActions) {
  actions = next;
  draw();
}

export function showDirectoryStatus(status: string) {
  state = { ...state, status };
  draw();
}

/** Mostra as regras; sem regras, avisa que a lista está vazia. */
export function renderList(rules: ListedRule[]) {
  state = {
    rules,
    status: rules.length
      ? ''
      : 'Nenhuma regra ainda. Crie a primeira para dizer à IA o que fazer nas conversas (agendar, vender, qualificar ou dar suporte). Dá para testar no simulador antes de usar com clientes.',
  };
  draw();
}

export function clearDirectory(status = '') {
  state = { rules: [], status };
  draw();
}

/** Devolve o foco ao cartão da regra ou, sem ele, ao botão de criar. */
export function focusDirectory(ruleId?: string) {
  const opener = ruleId
    ? Array.from(container?.querySelectorAll<HTMLElement>('[data-rule-id]') ?? []).find(
        (button) => button.dataset.ruleId === ruleId,
      )
    : undefined;
  (opener ?? document.getElementById('createRule'))?.focus();
}
