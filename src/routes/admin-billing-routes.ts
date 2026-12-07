import { adminBillingBody, getAdminBillingOverview, runAdminBillingAction } from '../billing';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const noStore = { 'Cache-Control': 'no-store' };

export async function handleAdminBillingRoutes(request: Request, env: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === '/api/admin/billing' && request.method === 'GET') {
    return jsonResponse(await getAdminBillingOverview(env.DB), 200, noStore);
  }
  if (
    request.method !== 'POST' ||
    !request.headers.get('content-type')?.startsWith('application/json')
  ) {
    return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);
  }
  const body = await readJsonBody(request, adminBillingBody, 32 * 1024);
  try {
    const result = await runAdminBillingAction(env, path, body);
    return jsonResponse(result.data, result.status, noStore);
  } catch (error) {
    if (error instanceof AppError) {
      return jsonResponse({ error: error.message, code: error.code }, error.status, error.headers);
    }
    throw error;
  }
}
