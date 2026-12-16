import type { ApiRoute, RouteReply } from '../../shared/api-contract';
import { type ApiCall, callApi } from '../core/api-client';
import { billingWorkspaceSlug } from '../core/state';

/**
 * Chamada da cobrança. O plano é do titular: na Conta, sem negócio aberto, qualquer negócio
 * dele serve de endereço para o servidor encontrar a assinatura.
 */
export function callBilling<R extends ApiRoute>(
  route: R,
  ...[request]: ApiCall<R>
): Promise<RouteReply<R>> {
  const call = { ...request, workspaceSlug: billingWorkspaceSlug() ?? undefined };
  return callApi(route, ...([call] as unknown as ApiCall<R>));
}
