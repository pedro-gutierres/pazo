import type { RequestPortalContext } from '../account';
import { sendPaymentLink } from '../app/integrations/online-payments';
import { settleChargeSubject } from '../app/integrations/payments-settlement';
import { listPendingCharges, paymentRoutes, submitChargeResolution } from '../payments';
import type { Env } from '../shared/types';
import { requireWorkspaceAuth } from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

export async function handlePaymentsRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
  ctx?: ExecutionContext,
) {
  const unmatched = unmatchedRoute(paymentRoutes, request, url);
  if (unmatched) return unmatched;
  const { tenant, user } = await requireWorkspaceAuth(request, env, portal);
  if (matchRoute(paymentRoutes.listCharges, request, url))
    return routeResponse(paymentRoutes.listCharges, await listPendingCharges(env.DB, tenant.id));
  if (matchRoute(paymentRoutes.sendLink, request, url)) {
    const body = await readRouteBody(paymentRoutes.sendLink, request);
    return routeResponse(paymentRoutes.sendLink, await sendPaymentLink(env, tenant.id, body));
  }
  const body = await readRouteBody(paymentRoutes.resolveCharge, request);
  const actor = { id: user.id, name: user.name || user.email };
  const result = await submitChargeResolution(env, tenant.id, actor, body, ctx);
  await settleChargeSubject(
    env.DB,
    tenant.id,
    result.subject_type,
    result.subject_id,
    result.confirmed ? 'paid' : 'pending',
  );
  return routeResponse(paymentRoutes.resolveCharge, result);
}
