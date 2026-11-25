import { authenticateAccount, authorizeWorkspace } from '../account/api-auth';
import { isSuperAdminAuthorized } from '../account/auth';
import { jsonResponse } from '../shared/http';
import { agencyOverview, periodRange } from '../account/agency-repo';
import type { Env } from '../shared/types';

const noStore = { 'Cache-Control':'private, no-store' };
const retiredRoutes = /^\/(?:r|api\/public\/report-logo|api\/workspace\/reports|api\/agency\/branding)(?:\/|$)/;
const denied = () => jsonResponse({error:'Acesso não autorizado.'},403);
const invalid = (error: string, status = 400) => jsonResponse({error},status);
const wrongMethod = () => invalid('Método não permitido.',405);

async function readObject(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body==='object' && !Array.isArray(body) ? body as Record<string,unknown> : null;
}

export async function handleAgencyRoutes(request: Request, env: Env, url: URL) {
  const path = url.pathname;
  if (retiredRoutes.test(path)) return jsonResponse({error:'Rota não encontrada.'},404,noStore);
  if (!path.startsWith('/api/agency/')) return null;
  try {
    const auth = await authenticateAccount(request,env);
    if ('response' in auth) return auth.response;
    const { user } = auth;
    if (isSuperAdminAuthorized(user.email,user.role,env)) return denied();
    if (path==='/api/agency/overview') {
      if (request.method!=='GET') return wrongMethod();
      const now = Date.now();
      const period = periodRange(url.searchParams.get('period') ?? '30d',now);
      if (!period) return invalid('Período inválido.');
      const result = await agencyOverview(env.DB,user.id,period,now);
      return jsonResponse(result,200,noStore);
    }
    const quota = /^\/api\/agency\/workspaces\/([a-zA-Z0-9_-]+)\/quota$/.exec(path);
    if (quota) {
      if (request.method!=='PATCH') return wrongMethod();
      const workspace = await authorizeWorkspace(env.DB,quota[1],user.id);
      if ('response' in workspace) return workspace.response;
      if (workspace.tenant.owner_user_id!==user.id) return denied();
      const limit = (await readObject(request))?.monthly_responses_limit;
      if (limit!==null && (typeof limit!=='number' || !Number.isSafeInteger(limit) || limit<0))
        return invalid('Informe um teto inteiro a partir de zero ou remova o teto.');
      const write = await env.DB.prepare('UPDATE tenants SET monthly_responses_limit=?3 WHERE id=?1 AND owner_user_id=?2 AND active=1')
        .bind(workspace.tenant.id,user.id,limit).run();
      return write.meta.changes ? jsonResponse({monthly_responses_limit:limit}) : denied();
    }
    return invalid('Rota não encontrada.',404);
  } catch (error) {
    console.error('[AGENCY] Falha ao processar solicitação.',error instanceof Error ? error.name : 'UnknownError');
    return invalid('Não foi possível completar a solicitação.',500);
  }
}
