import type { RuleConfirmation, RuleDetail, ListedRule } from '../rules/contract';
import { channelNames } from '../shared/dashboard-navigation';

export function ruleWorkspace() {
  return window.__PAZO_CONTEXT__?.workspaceSlug || window.currentUser?.tenantId || '';
}

const path = '/api/rules';
const headers = (workspace: string) => ({
  'content-type': 'application/json',
  'X-Workspace-Slug': workspace,
});

export const rulesApi = {
  async list(workspace: string): Promise<ListedRule[]> {
    const response = await fetch(path, { headers: headers(workspace) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar as regras.');
    return result.rules;
  },
  async get(workspace: string, id: string): Promise<RuleDetail> {
    const response = await fetch(path + '/' + encodeURIComponent(id), {
      headers: headers(workspace),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível carregar a regra.');
    return result.rule;
  },
  write(workspace: string, id: string | undefined, method: string, body: unknown) {
    return fetch(id ? path + '/' + encodeURIComponent(id) : path, {
      method,
      headers: headers(workspace),
      body: JSON.stringify(body),
    });
  },
};

export function confirmRuleAction(
  title: string,
  message: string,
  action: string,
  opener?: HTMLElement,
): Promise<boolean> {
  return window.pazoUI.confirmAction({
    title,
    message,
    action,
    danger: action === 'Excluir regra',
    opener,
  });
}

export function confirmRuleImpact(result: RuleConfirmation) {
  const lines = result.impact.map(
    ({ channel, pauses }) =>
      channelNames[channel] +
      (pauses
        ? ' · A IA será pausada até você resolver as pendências e reativar o atendimento.'
        : ' · As próximas respostas usarão a regra atualizada.'),
  );
  return confirmRuleAction('Revisar mudança no atendimento', lines.join('\n'), 'Aplicar mudança');
}
