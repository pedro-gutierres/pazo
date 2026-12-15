import type { RequestPortalContext } from '../account';
import { sendPaymentLink } from '../app/integrations/online-payments';
import { settleChargeSubject } from '../app/integrations/payments-settlement';
import { requireWorkspaceAuth } from './route-auth';
import {
  chargeResolutionBody,
  listPendingCharges,
  paymentLinkBody,
  submitChargeResolution,
} from '../payments';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const chargeBodyLimit = 32 * 1024;

export async function handlePaymentsRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
  ctx?: ExecutionContext,
) {
  if (url.pathname === '/api/payments/link') {
    if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
    const { tenant } = await requireWorkspaceAuth(request, env, portal);
    const body = await readJsonBody(request, paymentLinkBody, chargeBodyLimit);
    return jsonResponse(await sendPaymentLink(env, tenant.id, body));
  }
  if (url.pathname !== '/api/payments/charges') return null;
  const auth = await requireWorkspaceAuth(request, env, portal);
  const { tenant, user } = auth;
  if (request.method === 'GET') {
    return jsonResponse(await listPendingCharges(env.DB, tenant.id));
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const body = await readJsonBody(request, chargeResolutionBody, chargeBodyLimit);
  const actor = { id: user.id, name: user.name || user.email };
  const result = await submitChargeResolution(env, tenant.id, actor, body, ctx);
  await settleChargeSubject(
    env.DB,
    tenant.id,
    result.subject_type,
    result.subject_id,
    result.confirmed ? 'paid' : 'pending',
  );
  return jsonResponse(result);
}
