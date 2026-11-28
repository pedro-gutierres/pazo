import { connectionTab } from '../shared/dashboard-navigation';
import { authenticateAccount, authorizeWorkspace, requireSession } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import {
  encryptTenantTokenForEnv,
  getPrimaryMetaAppSecret,
  isSuperAdminAuthorized,
} from '../account/auth';
import { jsonResponse, SECURITY_HEADERS } from '../shared/http';
import { hexBytes, instagramGraph, instagramId } from '../channels/instagram';
import {
  connectedInstagramByExternalId,
  instagramAccountForWorkspace,
  saveInstagramConnection,
  disconnectWorkspaceInstagram,
  type InstagramAccount,
} from '../channels/instagram-accounts-repo';
import type { Env } from '../shared/types';

const base = '/api/channels/instagram';
const callbackPath = base + '/callback';
const denied = () => jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

function instagramSettings(env: Env) {
  const appId = env.META_APP_ID?.trim(),
    configId = env.META_IG_CONFIG_ID?.trim();
  const secret = getPrimaryMetaAppSecret(env);
  if (!appId || !configId || !secret || !env.IG_VERIFY_TOKEN?.trim()) return null;
  try {
    const redirect = new URL(env.META_IG_REDIRECT_URI || '');
    if (
      redirect.protocol !== 'https:' ||
      redirect.pathname !== callbackPath ||
      redirect.search ||
      redirect.hash ||
      redirect.username ||
      redirect.password
    )
      return null;
    return { appId, configId, secret, redirect: redirect.toString() };
  } catch {
    return null;
  }
}

async function stateHash(state: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
  return hexBytes(digest);
}

function status(account: InstagramAccount | null, configured: boolean) {
  return {
    configured,
    status: account?.status ?? 'disconnected',
    username: account?.username ?? null,
    display_name: account?.display_name ?? null,
    connected_at: account?.connected_at ?? null,
    last_error: account?.last_error ?? null,
  };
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

async function graphGet<T>(path: string, token: string): Promise<T> {
  const response = await fetch(instagramGraph + path, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('INSTAGRAM_PROFILE_FAILED');
  return response.json<T>();
}

async function instagramCallback(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response> {
  const account = await authenticateAccount(request, env, portal);
  if ('response' in account) return account.response;
  if (account.portal.kind !== 'main') return denied();
  if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) return denied();
  const state = url.searchParams.get('state') || '';
  if (!/^[a-f0-9-]{36}$/.test(state))
    return jsonResponse({ error: 'Solicitação de conexão inválida ou expirada.' }, 400);
  const hash = await stateHash(state);
  const stored =
    await env.DB.prepare(`UPDATE oauth_states SET consumed_at=?3 WHERE state_hash=?1 AND user_id=?2
    AND channel='instagram' AND consumed_at IS NULL AND expires_at>?3 RETURNING tenant_id`)
      .bind(hash, account.user.id, Date.now())
      .first<{ tenant_id: string }>();
  if (!stored) return jsonResponse({ error: 'Solicitação de conexão inválida ou expirada.' }, 400);
  const workspace = await authorizeWorkspace(
    env.DB,
    stored.tenant_id,
    account.user.id,
    account.portal,
  );
  if ('response' in workspace) return workspace.response;
  if (!workspace.canManageWorkspace) return denied();
  const respond = (result: string) =>
    callbackResult(
      url.origin,
      workspace.tenant.slug || workspace.tenant.id,
      result,
      account.user.slug,
    );
  const settings = instagramSettings(env);
  if (!settings || new URL(settings.redirect).origin !== url.origin) return respond('unavailable');
  if (url.searchParams.has('error')) return respond('canceled');
  const code = url.searchParams.get('code');
  if (!code || code.length > 4096) return respond('failed');

  try {
    const exchange = new URL(instagramGraph + '/oauth/access_token');
    exchange.search = new URLSearchParams({
      client_id: settings.appId,
      client_secret: settings.secret,
      code,
      redirect_uri: settings.redirect,
    }).toString();
    const response = await fetch(exchange, {
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
    if (!response.ok) return respond('failed');
    const { access_token: token } = await response.json<{ access_token?: string }>();
    if (typeof token !== 'string' || !token) return respond('failed');
    const [portfolio, assigned] = await Promise.all([
      graphGet<{ client_business_id?: string }>('/me?fields=client_business_id', token),
      graphGet<{ data?: { id: string; username?: string }[]; paging?: { next?: string } }>(
        '/me/assigned_instagram_accounts?fields=id,username&limit=2',
        token,
      ),
    ]);
    const businessId = instagramId(portfolio.client_business_id);
    if (!businessId) return respond('failed');
    if (assigned.data?.length !== 1 || assigned.paging?.next) return respond('select_one');
    const profile = assigned.data[0];
    const id = instagramId(profile.id);
    if (!id) return respond('failed');
    const [current, owner] = await Promise.all([
      instagramAccountForWorkspace(env.DB, stored.tenant_id),
      connectedInstagramByExternalId(env.DB, id),
    ]);
    if (
      (owner && owner.tenant_id !== stored.tenant_id) ||
      (current?.status === 'connected' && current.external_account_id !== id)
    )
      return respond('conflict');
    const detail = await graphGet<{ name?: string; username?: string }>(
      `/${id}?fields=name,username`,
      token,
    );
    const subscribed = await fetch(`${instagramGraph}/${id}/subscribed_apps`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ subscribed_fields: 'messages' }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!subscribed.ok || !(await subscribed.json<{ success?: boolean }>()).success)
      return respond('webhook_failed');
    const save = await saveInstagramConnection(
      env.DB,
      stored.tenant_id,
      {
        id,
        businessId,
        username: detail.username || profile.username || null,
        name: detail.name || null,
      },
      await encryptTenantTokenForEnv(token, env),
      JSON.stringify({
        config_id: settings.configId,
        webhook_subscribed: true,
        required_scopes: ['instagram_basic', 'instagram_manage_messages'],
      }),
      account.user.id,
      hash,
    );
    return respond(save.meta.changes ? 'connected' : 'failed');
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message))
      return respond('conflict');
    console.warn('[INSTAGRAM_CONNECT_FAILED]', { tenantId: stored.tenant_id });
    return respond('failed');
  }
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
  if ('response' in workspace) return workspace.response;
  if (!workspace.canManageWorkspace) return denied();
  const settings = instagramSettings(env);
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
    if (!settings || new URL(settings.redirect).origin !== url.origin) {
      return jsonResponse({ error: 'Conexão com Instagram indisponível neste ambiente.' }, 503);
    }
    const state = crypto.randomUUID();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM oauth_states WHERE expires_at<=?1').bind(now),
      env.DB.prepare(`INSERT INTO oauth_states(state_hash,tenant_id,user_id,channel,expires_at)
        VALUES(?1,?2,?3,'instagram',?4)`).bind(
        await stateHash(state),
        tenantId,
        workspace.user.id,
        now + 600_000,
      ),
    ]);
    const login = new URL('https://www.facebook.com/dialog/oauth');
    login.search = new URLSearchParams({
      client_id: settings.appId,
      config_id: settings.configId,
      redirect_uri: settings.redirect,
      response_type: 'code',
      prompt: 'login',
      state,
    }).toString();
    return jsonResponse({ url: login.toString() }, 200, { 'cache-control': 'no-store' });
  }
  if (action === '/disconnect') await disconnectWorkspaceInstagram(env.DB, tenantId);
  return jsonResponse(
    {
      instagram: status(await instagramAccountForWorkspace(env.DB, tenantId), Boolean(settings)),
      canConnectOAuth: workspace.portal.kind === 'main',
    },
    200,
    { 'cache-control': 'no-store' },
  );
}
