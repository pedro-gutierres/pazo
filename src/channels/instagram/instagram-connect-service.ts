import { encryptTenantTokenForEnv, getPrimaryMetaAppSecret } from '../../account';
import type { Env } from '../../shared/types';
import {
  hexBytes,
  instagramGraph,
  instagramGraphFailure,
  instagramGraphGet,
  instagramId,
  instagramLinkedPage,
  type InstagramLinkedPage,
} from './instagram';
import {
  connectedInstagramByExternalId,
  consumeInstagramOAuthState,
  createInstagramOAuthState,
  disconnectWorkspaceInstagram,
  instagramAccountForWorkspace,
  saveInstagramConnection,
  type InstagramAccount,
} from './instagram-accounts-repo';
import { instagramConversationStatus, instagramWebhookStatus } from './instagram-inbox';

const callbackPath = '/api/channels/instagram/callback';

/**
 * Dois logins da Meta para a mesma conexão:
 * - `instagram`: configuração compatível com o Login do Instagram, para contas sem Página.
 * - `facebook`: configuração que pede a Página vinculada e `pages_show_list`. Sem a Página,
 *   a Meta pode não entregar as DMs de contas que têm Página (ver docs/meta-app-review.md).
 */
const instagramLogins = ['instagram', 'facebook'] as const;
type InstagramLogin = (typeof instagramLogins)[number];

function instagramSettings(env: Env) {
  const appId = env.META_APP_ID?.trim();
  const configs: Partial<Record<InstagramLogin, string>> = {};
  const instagramConfig = env.META_IG_CONFIG_ID?.trim();
  const facebookConfig = env.META_IG_PAGE_CONFIG_ID?.trim();
  if (instagramConfig) configs.instagram = instagramConfig;
  if (facebookConfig) configs.facebook = facebookConfig;
  const secret = getPrimaryMetaAppSecret(env);
  if (!appId || !Object.keys(configs).length || !secret || !env.IG_VERIFY_TOKEN?.trim())
    return null;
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
    return { appId, configs, secret, redirect: redirect.toString() };
  } catch {
    return null;
  }
}

function instagramUsername(value: unknown) {
  const username = typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : '';
  return /^[a-z0-9_.]{1,30}$/.test(username) ? username : null;
}

async function stateHash(state: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
  return hexBytes(digest);
}

function linkedPage(account: InstagramAccount | null): InstagramLinkedPage | null {
  if (account?.status !== 'connected') return null;
  try {
    const value = (JSON.parse(account.metadata_json || '{}') as { linked_page?: unknown })
      .linked_page;
    return value === 'shared' ||
      value === 'not_shared' ||
      value === 'not_requested' ||
      value === 'unknown'
      ? value
      : null;
  } catch {
    return null;
  }
}

function formatInstagramStatus(
  account: InstagramAccount | null,
  settings: ReturnType<typeof instagramSettings>,
) {
  return {
    configured: Boolean(settings),
    logins: instagramLogins.filter((login) => settings?.configs[login]),
    linked_page: linkedPage(account),
    status: account?.status ?? 'disconnected',
    username: account?.username ?? null,
    display_name: account?.display_name ?? null,
    connected_at: account?.connected_at ?? null,
    last_error: account?.last_error ?? null,
  };
}

export async function consumeInstagramCallbackOAuthState(
  db: D1Database,
  state: string,
  userId: number,
): Promise<{ tenantId: string; stateHash: string } | null> {
  if (!/^[a-f0-9-]{36}$/.test(state)) return null;
  const hash = await stateHash(state);
  const stored = await consumeInstagramOAuthState(db, hash, userId, Date.now());
  if (!stored) return null;
  return { tenantId: stored.tenant_id, stateHash: hash };
}

export async function completeInstagramOAuthCallback(
  env: Env,
  params: {
    origin: string;
    hasError: boolean;
    code: string | null;
    tenantId: string;
    userId: number;
    stateHash: string;
  },
): Promise<string> {
  const settings = instagramSettings(env);
  if (!settings || new URL(settings.redirect).origin !== params.origin) return 'unavailable';
  if (params.hasError) return 'canceled';
  if (!params.code || params.code.length > 4096) return 'failed';

  let stage = 'exchange_code';
  try {
    const exchange = new URL(`${instagramGraph}/oauth/access_token`);
    exchange.search = new URLSearchParams({
      client_id: settings.appId,
      client_secret: settings.secret,
      code: params.code,
      redirect_uri: settings.redirect,
    }).toString();
    const response = await fetch(exchange, {
      signal: AbortSignal.timeout(10_000),
      redirect: 'manual',
    });
    if (!response.ok) {
      await instagramGraphFailure(stage, response);
      return 'failed';
    }
    const { access_token: token } = await response.json<{ access_token?: string }>();
    if (typeof token !== 'string' || !token) return 'failed';
    stage = 'list_authorized_assets';
    const [portfolio, assigned] = await Promise.all([
      instagramGraphGet<{ client_business_id?: string }>(
        '/me?fields=client_business_id',
        token,
        'read_portfolio',
      ),
      instagramGraphGet<{ data?: { id: string; username?: string }[]; paging?: { next?: string } }>(
        '/me/assigned_instagram_accounts?fields=id,username&limit=2',
        token,
        'list_instagram_accounts',
      ),
    ]);
    const businessId = instagramId(portfolio.client_business_id);
    if (!businessId) {
      await instagramGraphFailure('missing_portfolio');
      return 'failed';
    }
    const profile = assigned.data?.length === 1 && !assigned.paging?.next ? assigned.data[0] : null;
    if (!profile) return 'select_one';
    const id = instagramId(profile.id);
    if (!id) return 'failed';
    stage = 'check_account_ownership';
    const [current, owner] = await Promise.all([
      instagramAccountForWorkspace(env.DB, params.tenantId),
      connectedInstagramByExternalId(env.DB, id),
    ]);
    if (
      (owner && owner.tenant_id !== params.tenantId) ||
      (current?.status === 'connected' && current.external_account_id !== id)
    )
      return 'conflict';
    stage = 'read_instagram_profile';
    const detail = await instagramGraphGet<{ name?: string; username?: string }>(
      `/${id}?fields=name,username`,
      token,
      stage,
    );
    stage = 'subscribe_instagram_account';
    const subscribed = await fetch(`${instagramGraph}/${id}/subscribed_apps`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ subscribed_fields: 'messages' }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!subscribed.ok) {
      await instagramGraphFailure(stage, subscribed);
      return 'webhook_failed';
    }
    if (!(await subscribed.json<{ success?: boolean }>()).success) {
      await instagramGraphFailure(stage);
      return 'webhook_failed';
    }
    const page = await instagramLinkedPage(token, settings.appId, settings.secret);
    stage = 'save_instagram_account';
    const save = await saveInstagramConnection(
      env.DB,
      params.tenantId,
      {
        id,
        businessId,
        username: detail.username || profile.username || null,
        name: detail.name || null,
      },
      await encryptTenantTokenForEnv(token, env),
      JSON.stringify({
        webhook_subscribed: true,
        linked_page: page,
        required_scopes: [
          'instagram_basic',
          'instagram_manage_messages',
          'instagram_manage_events',
          ...(page === 'not_requested' ? [] : ['pages_show_list']),
        ],
      }),
      params.userId,
      params.stateHash,
    );
    return save.meta.changes ? 'connected' : 'failed';
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) return 'conflict';
    if (!(error instanceof Error && error.message === 'INSTAGRAM_GRAPH_REJECTED'))
      await instagramGraphFailure(stage);
    return 'failed';
  }
}

export type StartInstagramOAuthResult =
  | { ok: true; url: string }
  | { ok: false; status: number; error: string; code?: string };

export async function startInstagramOAuthConnection(
  env: Env,
  params: {
    origin: string;
    login: string | null;
    tenantId: string;
    userId: number;
  },
): Promise<StartInstagramOAuthResult> {
  const settings = instagramSettings(env);
  if (!settings || new URL(settings.redirect).origin !== params.origin) {
    return {
      ok: false,
      status: 503,
      error: 'Conexão com Instagram indisponível neste ambiente.',
    };
  }
  const chosen = instagramLogins.find((item) => item === params.login);
  const configId = chosen ? settings.configs[chosen] : undefined;
  if (!configId) {
    return {
      ok: false,
      status: 400,
      error: 'Escolha como conectar: pelo Instagram ou pelo Facebook.',
      code: 'INVALID_LOGIN',
    };
  }
  const state = crypto.randomUUID();
  const now = Date.now();
  await createInstagramOAuthState(
    env.DB,
    await stateHash(state),
    params.tenantId,
    params.userId,
    now,
    now + 600_000,
  );
  const login = new URL('https://www.facebook.com/dialog/oauth');
  login.search = new URLSearchParams({
    client_id: settings.appId,
    config_id: configId,
    redirect_uri: settings.redirect,
    response_type: 'code',
    prompt: 'login',
    state,
  }).toString();
  return { ok: true, url: login.toString() };
}

export async function getInstagramConnectionState(
  env: Env,
  params: {
    tenantId: string;
    canConnectOAuth: boolean;
    verifyWebhook?: boolean;
    verifyContact?: string | null;
  },
) {
  const settings = instagramSettings(env);
  const account = await instagramAccountForWorkspace(env.DB, params.tenantId);
  const verifyContact = instagramUsername(params.verifyContact);
  return {
    instagram: formatInstagramStatus(account, settings),
    ...(params.verifyWebhook ? { webhook: await instagramWebhookStatus(env, account) } : {}),
    ...(verifyContact
      ? { conversations: await instagramConversationStatus(env, account, verifyContact) }
      : {}),
    canConnectOAuth: params.canConnectOAuth,
  };
}

export async function disconnectInstagramConnection(
  env: Env,
  tenantId: string,
  canConnectOAuth: boolean,
) {
  await disconnectWorkspaceInstagram(env.DB, tenantId);
  return getInstagramConnectionState(env, { tenantId, canConnectOAuth });
}
