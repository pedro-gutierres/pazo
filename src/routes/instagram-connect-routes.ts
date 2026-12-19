import { authenticateAccount, isSuperAdminAuthorized, type RequestPortalContext } from '../account';
import { authorizeWorkspace } from '../app/workspace/workspace-session';
import {
  completeInstagramOAuthCallback,
  consumeInstagramCallbackOAuthState,
  disconnectInstagramConnection,
  getInstagramConnectionState,
  instagramConnectRoutes,
  startInstagramOAuthConnection,
} from '../channels';
import { connectionTab, workspacePath } from '../shared/dashboard-navigation';
import { matchRoutePath } from '../shared/api-contract';
import { AppError } from '../shared/errors';
import { jsonResponse, SECURITY_HEADERS } from '../shared/http';
import type { Env } from '../shared/types';
import { requireWorkspaceManager } from './route-auth';
import {
  matchRoute,
  readOptionalRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

const callbackPath = '/api/channels/instagram/callback';
const isConnectPath = (pathname: string) =>
  Object.values(instagramConnectRoutes).some((route) => matchRoutePath(route.path, pathname));
const denied = () => jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

const noStore = { 'cache-control': 'no-store' };

function callbackResult(
  origin: string,
  workspace: string,
  result: string,
  userSlug?: string | null,
  returnTo?: 'inicio' | null,
) {
  const target = new URL(
    userSlug
      ? workspacePath(userSlug, workspace, returnTo ?? connectionTab('instagram'))
      : '/inbox',
    origin,
  );
  if (!userSlug) target.searchParams.set('w', workspace);
  target.searchParams.set('instagram_connection', result);
  return new Response(null, {
    status: 303,
    headers: {
      ...SECURITY_HEADERS,
      location: target.toString(),
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}

async function instagramCallback(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response> {
  const account = await authenticateAccount(request, env, portal);
  if (account.portal.kind !== 'main') return denied();
  if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) return denied();

  const state = url.searchParams.get('state') || '';
  const stored = await consumeInstagramCallbackOAuthState(env.DB, state, account.user.id);
  if (!stored) return jsonResponse({ error: 'Solicitação de conexão inválida ou expirada.' }, 400);

  const workspace = await authorizeWorkspace(
    env.DB,
    stored.tenantId,
    account.user.id,
    account.portal,
  );
  if (!workspace.canManageWorkspace) return denied();

  const result = await completeInstagramOAuthCallback(env, {
    origin: url.origin,
    hasError: url.searchParams.has('error'),
    code: url.searchParams.get('code'),
    tenantId: stored.tenantId,
    userId: account.user.id,
    stateHash: stored.stateHash,
    intent: stored.intent,
    targetAccountId: stored.targetAccountId,
    expectedConnectionVersion: stored.expectedConnectionVersion,
  });
  return callbackResult(
    url.origin,
    workspace.tenant.slug || workspace.tenant.id,
    result,
    account.user.slug,
    stored.returnTo,
  );
}

export async function handleInstagramConnect(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  if (url.pathname === callbackPath && request.method === 'GET')
    return instagramCallback(request, env, url, portal);
  // As conversas e os ajustes do Instagram moram no mesmo prefixo e seguem para as rotas deles.
  if (!isConnectPath(url.pathname)) return null;
  const unmatched = unmatchedRoute(instagramConnectRoutes, request, url);
  if (unmatched) return unmatched;

  const workspace = await requireWorkspaceManager(request, env, portal);
  const tenantId = workspace.tenant.id;
  if (matchRoute(instagramConnectRoutes.start, request, url)) {
    if (workspace.portal.kind === 'team')
      throw new AppError(
        403,
        'MAIN_DOMAIN_REQUIRED',
        'Só quem criou a conta pode fazer a primeira conexão, entrando por pazo.dev.',
      );
    const query = readRouteQuery(instagramConnectRoutes.start, url);
    const started = await startInstagramOAuthConnection(env, {
      ...query,
      origin: url.origin,
      tenantId,
      userId: workspace.user.id,
    });
    return routeResponse(instagramConnectRoutes.start, started, 200, noStore);
  }

  const canConnectOAuth = workspace.portal.kind === 'main';
  if (matchRoute(instagramConnectRoutes.disconnect, request, url)) {
    const body = await readOptionalRouteBody(instagramConnectRoutes.disconnect, request);
    const state = await disconnectInstagramConnection(env, tenantId, canConnectOAuth, body);
    return routeResponse(instagramConnectRoutes.disconnect, state, 200, noStore);
  }
  const query = readRouteQuery(instagramConnectRoutes.status, url);
  const state = await getInstagramConnectionState(env, {
    tenantId,
    canConnectOAuth,
    channelAccountId: query.channelAccountId,
    verifyWebhook: query.verify_webhook === '1',
    verifyContact: query.verify_contact,
  });
  return routeResponse(instagramConnectRoutes.status, state, 200, noStore);
}
