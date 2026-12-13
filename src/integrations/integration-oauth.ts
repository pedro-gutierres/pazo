// Login OAuth comum das integrações (código de autorização + PKCE S256), em duas pernas:
// 1. retorno no domínio principal, sem sessão: confere o state, troca o código e guarda o
//    resultado criptografado no próprio state;
// 2. `finish` no portal de quem começou, com sessão: confere que é a mesma pessoa e grava a
//    ligação. Sem a segunda perna, o token pendente vence junto com o state.
import { logWarn } from '../shared/log';
import { saveIntegrationConnection } from './integration-connections-repo';
import {
  decryptSecret,
  encryptSecret,
  pkceChallenge,
  randomUrlToken,
  sha256Hex,
} from './integration-crypto';
import { integrationErrorCode } from './integration-work';
import {
  clearOAuthPendingTokens,
  clearOAuthPendingTokensStatement,
  consumeOAuthStateRow,
  findOpenOAuthState,
  insertOAuthState,
  type OAuthStateRow,
  storeOAuthPendingTokens,
} from './integration-oauth-states-repo';
import {
  type IntegrationRuntime,
  type OAuthAccount,
  OAuthConnectRefused,
  type OAuthProviderAdapter,
  type OAuthTokens,
} from './integration-provider';
import type {
  IntegrationConnectResult,
  OAuthIntegrationProvider,
  OAuthStateProvider,
} from './integrations-contract';

/** Um login começado vale por 10 minutos. */
export const OAUTH_STATE_TTL_MS = 10 * 60_000;

const STATE_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

export async function oauthStateHash(state: string): Promise<string | null> {
  return STATE_PATTERN.test(state) ? sha256Hex(state) : null;
}

/** Endereço fixo de retorno do serviço, sempre no domínio principal. */
export function integrationCallbackUrl(mainOrigin: string, provider: OAuthIntegrationProvider) {
  return `${mainOrigin}/integrations/${provider}/callback`;
}

/** Caminho interno do painel para onde o login volta (nunca outro site). */
export function safeReturnPath(value: string | null | undefined): string {
  const path = value?.trim() ?? '';
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\s]/.test(path) || path.length > 300)
    return '/';
  return path;
}

/** Cria o state de uso único (só o hash fica no banco) e devolve o valor que vai na URL. */
export async function createOAuthState(
  db: D1Database,
  params: {
    provider: OAuthStateProvider;
    tenantId: string;
    userId: number;
    personId?: number | null;
    intent?: 'add' | 'reconnect';
    targetAccountId?: number | null;
    expectedConnectionVersion?: number | null;
    codeVerifierEnc?: string | null;
    finishOrigin?: string | null;
    returnTo?: string | null;
  },
  now: number,
): Promise<string> {
  const state = randomUrlToken();
  await insertOAuthState(
    db,
    {
      stateHash: await sha256Hex(state),
      tenantId: params.tenantId,
      userId: params.userId,
      provider: params.provider,
      personId: params.personId ?? null,
      intent: params.intent ?? 'add',
      targetAccountId: params.targetAccountId ?? null,
      expectedConnectionVersion: params.expectedConnectionVersion ?? null,
      codeVerifierEnc: params.codeVerifierEnc ?? null,
      finishOrigin: params.finishOrigin ?? null,
      returnTo: params.returnTo ?? null,
      expiresAt: now + OAUTH_STATE_TTL_MS,
    },
    now,
  );
  return state;
}

/** Consome o state de quem o criou (login de uma perna só, como o do Instagram). */
export async function consumeOAuthState(
  db: D1Database,
  provider: OAuthStateProvider,
  state: string,
  userId: number,
  now: number,
): Promise<OAuthStateRow | null> {
  const hash = await oauthStateHash(state);
  if (!hash) return null;
  return consumeOAuthStateRow(db, hash, provider, userId, now);
}

/** Começa a ligação: grava state + verificador PKCE e devolve o endereço de login do serviço. */
export async function startIntegrationOAuth(
  runtime: IntegrationRuntime,
  adapter: OAuthProviderAdapter,
  params: {
    tenantId: string;
    userId: number;
    personId: number | null;
    mainOrigin: string;
    finishOrigin: string;
    returnTo: string;
  },
): Promise<string> {
  const verifier = randomUrlToken(48);
  const state = await createOAuthState(
    runtime.db,
    {
      provider: adapter.provider,
      tenantId: params.tenantId,
      userId: params.userId,
      personId: params.personId,
      codeVerifierEnc: await encryptSecret(verifier, runtime.env),
      finishOrigin: params.finishOrigin,
      returnTo: safeReturnPath(params.returnTo),
    },
    runtime.now(),
  );
  return adapter.authorizeUrl(runtime.env, {
    state,
    codeChallenge: await pkceChallenge(verifier),
    redirectUri: integrationCallbackUrl(params.mainOrigin, adapter.provider),
  });
}

/** Endereço de volta ao painel com o resultado do login. */
export function integrationReturnUrl(
  origin: string,
  returnTo: string | null,
  provider: OAuthIntegrationProvider,
  result: IntegrationConnectResult,
): string {
  const target = new URL(safeReturnPath(returnTo), origin);
  target.searchParams.set('integration', provider);
  target.searchParams.set('integration_result', result);
  return target.toString();
}

export type OAuthCallbackOutcome =
  | { kind: 'redirect'; url: string }
  /** State desconhecido, vencido ou já usado: não há para onde voltar com segurança. */
  | { kind: 'invalid' };

interface PendingTokens {
  tokens: OAuthTokens;
  account: OAuthAccount;
}

/** Primeira perna: retorno do serviço no domínio principal, sem sessão. */
export async function receiveIntegrationOAuthCallback(
  runtime: IntegrationRuntime,
  adapter: OAuthProviderAdapter,
  params: { mainOrigin: string; state: string; code: string | null; error: string | null },
): Promise<OAuthCallbackOutcome> {
  const hash = await oauthStateHash(params.state);
  if (!hash) return { kind: 'invalid' };
  const stored = await findOpenOAuthState(runtime.db, hash, adapter.provider, runtime.now());
  if (!stored?.finish_origin || stored.pending_tokens_enc) return { kind: 'invalid' };
  const back = (result: IntegrationConnectResult) => ({
    kind: 'redirect' as const,
    url: integrationReturnUrl(stored.finish_origin!, stored.return_to, adapter.provider, result),
  });
  const giveUp = async (result: IntegrationConnectResult) => {
    await consumeOAuthStateRow(runtime.db, hash, adapter.provider, null, runtime.now());
    return back(result);
  };

  if (params.error) return giveUp('canceled');
  const verifier = await decryptSecret(stored.code_verifier_enc, runtime.env);
  if (!params.code || params.code.length > 4096 || !verifier) return giveUp('failed');

  let exchanged: PendingTokens;
  try {
    exchanged = await adapter.exchangeCode(runtime, {
      code: params.code,
      codeVerifier: verifier,
      redirectUri: integrationCallbackUrl(params.mainOrigin, adapter.provider),
    });
  } catch (error) {
    if (error instanceof OAuthConnectRefused) return giveUp(error.result);
    logWarn('INTEGRATION_OAUTH_EXCHANGE_FAILED', {
      tenant_id: stored.tenant_id,
      details: { provider: adapter.provider, code: integrationErrorCode(error) },
    });
    return giveUp('failed');
  }
  const pending = await encryptSecret(JSON.stringify(exchanged), runtime.env);
  const saved = await storeOAuthPendingTokens(
    runtime.db,
    hash,
    adapter.provider,
    pending,
    runtime.now(),
  );
  if (!saved) return { kind: 'invalid' };
  const finish = new URL(`/integrations/${adapter.provider}/finish`, stored.finish_origin);
  finish.searchParams.set('state', params.state);
  return { kind: 'redirect', url: finish.toString() };
}

/** Quem começou o login (para conferir a permissão antes de gravar a ligação). */
export async function findPendingIntegrationOAuth(
  db: D1Database,
  provider: OAuthIntegrationProvider,
  state: string,
  now: number,
) {
  const hash = await oauthStateHash(state);
  if (!hash) return null;
  const stored = await findOpenOAuthState(db, hash, provider, now);
  if (!stored?.pending_tokens_enc) return null;
  return {
    tenantId: stored.tenant_id,
    userId: stored.user_id,
    personId: stored.person_id,
    finishOrigin: stored.finish_origin,
    returnTo: stored.return_to,
  };
}

function parsePending(raw: string | null): PendingTokens | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as PendingTokens;
    return typeof value?.tokens?.accessToken === 'string' &&
      typeof value?.account?.externalAccountId === 'string' &&
      value.account.externalAccountId
      ? value
      : null;
  } catch {
    return null;
  }
}

/**
 * Segunda perna: com a sessão de quem começou, consome o state e grava a ligação. Devolve
 * `null` quando o state não serve mais (vencido, usado ou de outra pessoa).
 */
export async function finishIntegrationOAuth(
  runtime: IntegrationRuntime,
  provider: OAuthIntegrationProvider,
  params: { state: string; userId: number },
): Promise<{ url: string; tenantId: string; personId: number | null } | null> {
  const hash = await oauthStateHash(params.state);
  if (!hash) return null;
  const stored = await consumeOAuthStateRow(
    runtime.db,
    hash,
    provider,
    params.userId,
    runtime.now(),
  );
  if (!stored?.finish_origin) return null;
  const done = (result: IntegrationConnectResult) => ({
    url: integrationReturnUrl(stored.finish_origin!, stored.return_to, provider, result),
    tenantId: stored.tenant_id,
    personId: stored.person_id,
  });
  const pending = parsePending(await decryptSecret(stored.pending_tokens_enc, runtime.env));
  if (!pending) {
    await clearOAuthPendingTokens(runtime.db, hash);
    return done('failed');
  }
  const { tokens, account } = pending;
  await saveIntegrationConnection(
    runtime.db,
    {
      tenantId: stored.tenant_id,
      provider,
      personId: stored.person_id,
      externalAccountId: account.externalAccountId,
      displayLabel: account.displayLabel,
      accessTokenEnc: await encryptSecret(tokens.accessToken, runtime.env),
      refreshTokenEnc: tokens.refreshToken
        ? await encryptSecret(tokens.refreshToken, runtime.env)
        : null,
      tokenExpiresAt: tokens.expiresAt,
      scopes: tokens.scopes,
      connectedBy: params.userId,
    },
    runtime.now(),
    [clearOAuthPendingTokensStatement(runtime.db, hash)],
  );
  return done('connected');
}
