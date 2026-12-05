import { confirmAction } from '../ui/confirmation-ui';
import { apiFetch, apiJson } from '../core/fetch';
import { dashboardContext } from '../core/context';
import { currentUser } from '../core/state';
import type {
  ListedRule,
  RuleConfirmation,
  RuleDetail,
  RuleDetailResponse,
  RulesListResponse,
} from '../../rules/contract';
import { channelNames } from '../../shared/dashboard-navigation';

export function ruleWorkspace() {
  return dashboardContext?.workspaceSlug || currentUser.value?.tenantId || '';
}

const path = '/api/rules';
const headers = (workspace: string) => ({
  'content-type': 'application/json',
  'X-Workspace-Slug': workspace,
});

export const rulesApi = {
  async list(workspace: string): Promise<ListedRule[]> {
    const result = await apiJson<RulesListResponse>(
      path,
      { headers: headers(workspace) },
      'Não foi possível carregar as regras.',
    );
    return result.rules;
  },
  async get(workspace: string, id: string): Promise<RuleDetail> {
    const result = await apiJson<RuleDetailResponse>(
      path + '/' + encodeURIComponent(id),
      { headers: headers(workspace) },
      'Não foi possível carregar a regra.',
    );
    return result.rule;
  },
  write(workspace: string, id: string | undefined, method: string, body: unknown) {
    return apiFetch(id ? path + '/' + encodeURIComponent(id) : path, {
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
  return confirmAction({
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
