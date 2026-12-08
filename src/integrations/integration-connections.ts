// Uso das ligações: token sempre válido (renovação sem corrida) e desligar.
import { AppError } from '../shared/errors';
import { logWarn } from '../shared/log';
import { decryptSecret, encryptSecret } from './integration-crypto';
import {
  getIntegrationConnection,
  type IntegrationConnectionRow,
  markIntegrationDisconnected,
  markIntegrationNeedsReconnect,
  replaceIntegrationTokens,
} from './integration-connections-repo';
import { IntegrationHttpError } from './integration-http';
import { deleteOpenOAuthStates } from './integration-oauth-states-repo';
import type { IntegrationRuntime, OAuthProviderAdapter } from './integration-provider';
import { isOAuthIntegrationProvider } from './integrations-contract';

/** Renova quando faltam menos de 5 minutos para o token vencer. */
export const TOKEN_RENEW_MARGIN_MS = 5 * 60_000;

export class IntegrationReconnectError extends AppError {
  constructor(readonly connectionId: number) {
    super(
      409,
      'INTEGRATION_RECONNECT_REQUIRED',
      'Precisa entrar de novo na conta ligada. Abra Conexões e conecte outra vez.',
    );
  }
}

function needsRenewal(connection: IntegrationConnectionRow, now: number): boolean {
  return (
    connection.token_expires_at !== null &&
    connection.token_expires_at - now < TOKEN_RENEW_MARGIN_MS
  );
}

async function reload(runtime: IntegrationRuntime, connection: IntegrationConnectionRow) {
  return getIntegrationConnection(runtime.db, connection.tenant_id, connection.id);
}

async function revokedByService(
  runtime: IntegrationRuntime,
  connection: IntegrationConnectionRow,
): Promise<IntegrationConnectionRow | null> {
  // Outro executor pode ter renovado com o mesmo refresh token logo antes (o Mercado Pago
  // troca o refresh token a cada renovação): relê antes de pedir um novo login.
  const latest = await reload(runtime, connection);
  if (latest && latest.status === 'connected' && latest.token_version !== connection.token_version)
    return latest;
  await markIntegrationNeedsReconnect(runtime.db, connection, 'TOKEN_REVOKED', runtime.now());
  logWarn('INTEGRATION_TOKEN_REVOKED', {
    tenant_id: connection.tenant_id,
    details: { provider: connection.provider, connection_id: connection.id },
  });
  return null;
}

async function renew(
  runtime: IntegrationRuntime,
  adapter: OAuthProviderAdapter,
  connection: IntegrationConnectionRow,
): Promise<IntegrationConnectionRow> {
  const refreshToken = await decryptSecret(connection.refresh_token_enc, runtime.env);
  if (!refreshToken) {
    const latest = await revokedByService(runtime, connection);
    if (latest) return latest;
    throw new IntegrationReconnectError(connection.id);
  }
  let result: Awaited<ReturnType<OAuthProviderAdapter['refreshTokens']>>;
  try {
    result = await adapter.refreshTokens(runtime, refreshToken);
  } catch (error) {
    if (error instanceof IntegrationHttpError && error.code === 'UNAUTHORIZED') {
      result = { kind: 'revoked' };
    } else {
      throw error;
    }
  }
  if (result.kind === 'revoked') {
    const latest = await revokedByService(runtime, connection);
    if (latest) return latest;
    throw new IntegrationReconnectError(connection.id);
  }
  const tokens = result.tokens;
  // Quem perde a corrida (`false`) só relê: o token já foi renovado por outro executor.
  await replaceIntegrationTokens(
    runtime.db,
    connection,
    {
      accessTokenEnc: await encryptSecret(tokens.accessToken, runtime.env),
      refreshTokenEnc: tokens.refreshToken
        ? await encryptSecret(tokens.refreshToken, runtime.env)
        : connection.refresh_token_enc,
      tokenExpiresAt: tokens.expiresAt,
      scopes: tokens.scopes,
    },
    runtime.now(),
  );
  const latest = await reload(runtime, connection);
  if (latest?.status !== 'connected') throw new IntegrationReconnectError(connection.id);
  return latest;
}

/**
 * Devolve um access token válido da ligação, renovando antes quando preciso. Ligação desligada,
 * recusada pelo serviço ou com token ilegível pede um novo login (`IntegrationReconnectError`).
 */
export async function integrationAccessToken(
  runtime: IntegrationRuntime,
  adapter: OAuthProviderAdapter,
  connection: IntegrationConnectionRow,
): Promise<string> {
  if (connection.provider !== adapter.provider || connection.status !== 'connected')
    throw new IntegrationReconnectError(connection.id);
  const current = needsRenewal(connection, runtime.now())
    ? await renew(runtime, adapter, connection)
    : connection;
  const token = await decryptSecret(current.access_token_enc, runtime.env);
  if (token) return token;
  await markIntegrationNeedsReconnect(runtime.db, current, 'TOKEN_UNREADABLE', runtime.now());
  throw new IntegrationReconnectError(connection.id);
}

/**
 * Desliga a ligação: revoga no serviço quando há como (melhor esforço), apaga os tokens e os
 * logins pela metade do mesmo serviço.
 */
export async function disconnectIntegrationConnection(
  runtime: IntegrationRuntime,
  adapter: OAuthProviderAdapter | null,
  connection: IntegrationConnectionRow,
): Promise<void> {
  if (adapter?.revokeToken && connection.status === 'connected') {
    const token =
      (await decryptSecret(connection.refresh_token_enc, runtime.env)) ??
      (await decryptSecret(connection.access_token_enc, runtime.env));
    if (token) {
      try {
        await adapter.revokeToken(runtime, token);
      } catch {
        logWarn('INTEGRATION_REVOKE_FAILED', {
          tenant_id: connection.tenant_id,
          details: { provider: connection.provider, connection_id: connection.id },
        });
      }
    }
  }
  await markIntegrationDisconnected(runtime.db, connection.tenant_id, connection.id, runtime.now());
  if (isOAuthIntegrationProvider(connection.provider)) {
    await deleteOpenOAuthStates(
      runtime.db,
      connection.tenant_id,
      connection.provider,
      connection.person_id,
    );
  }
}
