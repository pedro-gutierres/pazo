// O que cada adaptador de serviço cumpre. O adaptador só fala com o serviço e devolve dados
// tipados; quem decide e grava é o domínio dono do dado, ligado por `src/app/`.
import type { Env } from '../shared/types';
import type { FetchLike } from './integration-http';
import type { IntegrationConnectResult, OAuthIntegrationProvider } from './integrations-contract';

export type IntegrationEnv = Pick<
  Env,
  | 'TOKEN_ENCRYPTION_KEY'
  | 'APP_BASE_DOMAIN'
  | 'MP_CLIENT_ID'
  | 'MP_CLIENT_SECRET'
  | 'MP_WEBHOOK_SECRET'
  | 'MP_PLATFORM_ID'
  | 'GOOGLE_OAUTH_CLIENT_ID'
  | 'GOOGLE_OAUTH_CLIENT_SECRET'
>;

/** Dependências de quem chama um serviço: trocáveis nos testes (sem rede, relógio fixo). */
export interface IntegrationRuntime {
  db: D1Database;
  env: IntegrationEnv;
  fetch: FetchLike;
  now: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function integrationRuntime(env: Env & IntegrationEnv): IntegrationRuntime {
  return { db: env.DB, env, fetch: (input, init) => fetch(input, init), now: Date.now };
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  /** Validade do access token em milissegundos (`null` quando o serviço não informa). */
  expiresAt: number | null;
  scopes: string | null;
}

export interface OAuthAccount {
  /** Quem entrou do outro lado (user_id do Mercado Pago, e-mail do Google). */
  externalAccountId: string;
  /** O que o painel mostra da conta ligada. */
  displayLabel: string | null;
}

export type OAuthRefreshResult = { kind: 'renewed'; tokens: OAuthTokens } | { kind: 'revoked' };

export interface OAuthProviderAdapter {
  provider: OAuthIntegrationProvider;
  /** O serviço só aparece quando as variáveis dele existem. */
  isConfigured(env: IntegrationEnv): boolean;
  authorizeUrl(
    env: IntegrationEnv,
    params: { state: string; codeChallenge: string; redirectUri: string },
  ): string;
  exchangeCode(
    runtime: IntegrationRuntime,
    params: { code: string; codeVerifier: string; redirectUri: string },
  ): Promise<{ tokens: OAuthTokens; account: OAuthAccount }>;
  /** Renova o access token. `revoked` quando o serviço recusa o refresh token. */
  refreshTokens(runtime: IntegrationRuntime, refreshToken: string): Promise<OAuthRefreshResult>;
  /** Revoga no serviço ao desconectar, quando o serviço oferece. Melhor esforço. */
  revokeToken?(runtime: IntegrationRuntime, token: string): Promise<void>;
}

/** O serviço conectou, mas sem o que o Pazo precisa: volta ao painel com este resultado. */
export class OAuthConnectRefused extends Error {
  constructor(readonly result: Exclude<IntegrationConnectResult, 'connected'>) {
    super(`OAUTH_CONNECT_${result.toUpperCase()}`);
    this.name = 'OAuthConnectRefused';
  }
}
