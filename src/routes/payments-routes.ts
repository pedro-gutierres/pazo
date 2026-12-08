import type { RequestPortalContext } from '../account';
import { syncOrderPaymentFromCharge } from '../app/orders';
import { syncQuotePaymentFromCharge } from '../app/quotes';
import { requireSession } from '../app/workspace-session';
import { chargeResolutionBody, listPendingCharges, submitChargeResolution } from '../payments';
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
  if (url.pathname !== '/api/payments/charges') return null;
  const auth = await requireSession(request, env, portal);
  const { tenant, user } = auth;
  if (request.method === 'GET') {
    return jsonResponse(await listPendingCharges(env.DB, tenant.id));
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const body = await readJsonBody(request, chargeResolutionBody, chargeBodyLimit);
  const actor = { id: user.id, name: user.name || user.email };
  const result = await submitChargeResolution(env, tenant.id, actor, body, ctx);
  if (result.subject_type === 'order') {
    await syncOrderPaymentFromCharge(env.DB, tenant.id, result.subject_id, result.confirmed);
  } else if (result.subject_type === 'quote') {
    await syncQuotePaymentFromCharge(env.DB, tenant.id, result.subject_id, result.confirmed);
  }
  return jsonResponse(result);
}
