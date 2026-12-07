import { billingActionBody, getBillingSummary, runBillingAction } from '../billing';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env, Tenant } from '../shared/types';

const noStore = { 'Cache-Control': 'no-store' };

export async function handleBillingRoutes(
  request: Request,
  env: Env,
  tenant: Tenant,
  canManageBilling: boolean,
  userId?: number,
): Promise<Response> {
  if (!canManageBilling) {
    return jsonResponse({ error: 'Apenas o titular pode acessar o Plano.' }, 403);
  }
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/billing' && request.method === 'GET') {
    return jsonResponse(await getBillingSummary(env, tenant, userId), 200, noStore);
  }

  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return jsonResponse({ error: 'Envie os dados em JSON.' }, 415);
  }
  const body = await readJsonBody(request, billingActionBody, 32 * 1024);
  const result = await runBillingAction(env, tenant, path, body, url, userId);
  return jsonResponse(result.data, 200, result.noStore ? noStore : undefined);
}
