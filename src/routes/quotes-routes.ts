import type { RequestPortalContext } from '../account';
import {
  applyQuoteAction,
  getQuotesAttendanceState,
  listWorkspaceQuotes,
  saveQuotesAttendanceConfig,
} from '../app/quotes';
import { requireSession } from '../app/workspace-session';
import { businessVerticals } from '../shared/business-presets';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import { quoteActionBody, quotesAttendanceBody } from '../shared/quotes-contract';
import type { Env } from '../shared/types';

const BODY_LIMIT = 32 * 1024;

export async function handleQuotesRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const path = url.pathname;
  if (path !== '/api/quotes' && !path.startsWith('/api/quotes/')) return null;

  const { tenant, canManageWorkspace } = await requireSession(request, env, portal);
  if (!businessVerticals(tenant).includes('quotes')) {
    throw new AppError(403, undefined, 'Este negócio não trabalha com orçamentos.');
  }
  const method = request.method;

  if (path === '/api/quotes') {
    if (method !== 'GET') return jsonResponse({ error: 'Método não permitido.' }, 405);
    return jsonResponse(await listWorkspaceQuotes(env.DB, tenant.id));
  }

  if (path === '/api/quotes/attendance') {
    if (method === 'GET') return jsonResponse(await getQuotesAttendanceState(env.DB, tenant.id));
    if (method !== 'PUT') return jsonResponse({ error: 'Método não permitido.' }, 405);
    if (!canManageWorkspace) {
      throw new AppError(403, undefined, 'Acesso exclusivo à administração do negócio.');
    }
    const body = await readJsonBody(request, quotesAttendanceBody, BODY_LIMIT);
    return jsonResponse({ attendance: await saveQuotesAttendanceConfig(env.DB, tenant.id, body) });
  }

  const match = path.match(/^\/api\/quotes\/([a-zA-Z0-9_-]{1,80})$/);
  if (match) {
    if (method !== 'PATCH') return jsonResponse({ error: 'Método não permitido.' }, 405);
    const body = await readJsonBody(request, quoteActionBody, BODY_LIMIT);
    return jsonResponse(await applyQuoteAction(env, tenant.id, match[1]!, body));
  }

  return jsonResponse({ error: 'Rota não encontrada.' }, 404);
}
