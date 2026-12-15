import * as v from 'valibot';
import { authenticateAccount, isSuperAdminAuthorized, type RequestPortalContext } from '../account';
import { authorizeWorkspace, requireSession } from '../app/workspace/workspace-session';
import {
  completeInstagramOAuthCallback,
  consumeInstagramCallbackOAuthState,
  disconnectInstagramConnection,
  getInstagramConnectionState,
  startInstagramOAuthConnection,
} from '../channels';
import { connectionTab } from '../shared/dashboard-navigation';
import { jsonResponse, readOptionalJsonBody, SECURITY_HEADERS } from '../shared/http';
import type { Env } from '../shared/types';

const base = '/api/channels/instagram';
const denied = () => jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

const instagramDisconnectBody = v.strictObject({
  channelAccountId: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1, 'Conexão inválida.'))),
  expectedConnectionVersion: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(0, 'Versão inválida.')),
  ),
});

function parseOptionalInt(raw: string | null, min: number): number | undefined | 'invalid' {
  if (raw === null || raw === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min) return 'invalid';
  return parsed;
}

function callbackResult(
  origin: string,
  workspace: string,
  result: string,
  userSlug?: string | null,
) {
  const target = new URL(
    userSlug ? `/${encodeURIComponent(userSlug)}/${encodeURIComponent(workspace)}` : '/inbox',
    origin,
  );
  if (!userSlug) target.searchParams.set('w', workspace);
  target.hash = connectionTab('instagram');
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
  );
}

export async function handleInstagramConnect(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  if (
    !['/connect/start', '/callback', '/status', '/disconnect'].some(
      (path) => url.pathname === base + path,
    )
  )
    return null;
  const action = url.pathname.slice(base.length);
  if (request.method !== (action === '/disconnect' ? 'POST' : 'GET')) {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }
  if (action === '/callback') return instagramCallback(request, env, url, portal);

  const workspace = await requireSession(request, env, portal);
  if (!workspace.canManageWorkspace) return denied();

  const tenantId = workspace.tenant.id;
  if (action === '/connect/start') {
    if (workspace.portal.kind === 'team') {
      return jsonResponse(
        {
          error:
            'A conexão inicial do Instagram com a Meta deve ser feita pelo titular no painel principal (pazo.dev).',
          code: 'MAIN_DOMAIN_REQUIRED',
        },
        403,
      );
    }
    const rawIntent = url.searchParams.get('intent');
    if (rawIntent !== null && rawIntent !== 'add' && rawIntent !== 'reconnect') {
      return jsonResponse({ error: 'Ação de conexão inválida.' }, 400);
    }
    const channelAccountId = parseOptionalInt(url.searchParams.get('channelAccountId'), 1);
    const expectedConnectionVersion = parseOptionalInt(
      url.searchParams.get('expectedConnectionVersion'),
      0,
    );
    if (channelAccountId === 'invalid' || expectedConnectionVersion === 'invalid') {
      return jsonResponse({ error: 'Conexão inválida.' }, 400);
    }
    const started = await startInstagramOAuthConnection(env, {
      origin: url.origin,
      login: url.searchParams.get('login'),
      tenantId,
      userId: workspace.user.id,
      intent: rawIntent ?? 'add',
      channelAccountId,
      expectedConnectionVersion,
    });
    if (!started.ok) {
      return jsonResponse(
        started.code ? { error: started.error, code: started.code } : { error: started.error },
        started.status,
      );
    }
    return jsonResponse({ url: started.url }, 200, { 'cache-control': 'no-store' });
  }

  const canConnectOAuth = workspace.portal.kind === 'main';
  if (action === '/disconnect') {
    const body = await readOptionalJsonBody(request, instagramDisconnectBody, 16 * 1024);
    const payload = await disconnectInstagramConnection(env, tenantId, canConnectOAuth, body);
    return jsonResponse(payload, 200, { 'cache-control': 'no-store' });
  }
  const channelAccountId = parseOptionalInt(url.searchParams.get('channelAccountId'), 1);
  if (channelAccountId === 'invalid') {
    return jsonResponse({ error: 'Conexão inválida.' }, 400);
  }
  const payload = await getInstagramConnectionState(env, {
    tenantId,
    canConnectOAuth,
    channelAccountId,
    verifyWebhook: url.searchParams.get('verify_webhook') === '1',
    verifyContact: url.searchParams.get('verify_contact'),
  });
  return jsonResponse(payload, 200, { 'cache-control': 'no-store' });
}
