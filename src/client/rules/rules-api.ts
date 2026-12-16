import { confirmAction } from '../ui/confirmation-ui';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import { dashboardContext } from '../core/context';
import { currentUser } from '../core/state';
import type { RuleConfirmation } from '../../rules/contract';
import { ruleRoutes } from '../../rules/rule-input-contract';
import type { RouteRequest } from '../../shared/api-contract';
import { channelNames } from '../../shared/dashboard-navigation';

export function ruleWorkspace() {
  return dashboardContext?.workspaceSlug || currentUser.value?.tenantId || '';
}

type SaveRoute = typeof ruleRoutes.create;
type RemoveRoute = typeof ruleRoutes.remove;

export const rulesApi = {
  async list(workspaceSlug: string) {
    const fallbackError = 'Não foi possível carregar as regras.';
    return (await callApi(ruleRoutes.list, { workspaceSlug, fallbackError })).rules;
  },
  async get(workspaceSlug: string, id: string) {
    const fallbackError = 'Não foi possível carregar a regra.';
    return (await callApi(ruleRoutes.read, { params: { id }, workspaceSlug, fallbackError })).rule;
  },
  save(workspaceSlug: string, id: string | undefined, body: RouteRequest<SaveRoute>['body']) {
    const fallbackError = 'Não foi possível salvar a regra.';
    return id
      ? callApi(ruleRoutes.update, { params: { id }, body, workspaceSlug, fallbackError })
      : callApi(ruleRoutes.create, { body, workspaceSlug, fallbackError });
  },
  remove(workspaceSlug: string, id: string, body: RouteRequest<RemoveRoute>['body']) {
    const fallbackError = 'Não foi possível excluir a regra.';
    return callApi(ruleRoutes.remove, { params: { id }, body, workspaceSlug, fallbackError });
  },
};

/** O que o servidor pede para o dono conferir antes de gravar; outro erro segue adiante. */
export function ruleReview<Review extends { code: string }>(
  error: unknown,
  code: Review['code'],
): Review {
  if (error instanceof ApiError && error.code === code) return error.payload as Review;
  throw error;
}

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
