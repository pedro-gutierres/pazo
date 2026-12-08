// Mercado Pago: login do vendedor (código de autorização + PKCE) e renovação do token.
// O refresh token troca a cada renovação; o access token vale cerca de 180 dias.
import { integrationFetch, IntegrationHttpError } from './integration-http';
import type {
  IntegrationEnv,
  IntegrationRuntime,
  OAuthProviderAdapter,
  OAuthTokens,
} from './integration-provider';

export const MP_AUTH_URL = 'https://auth.mercadopago.com/authorization';
export const MP_API = 'https://api.mercadopago.com';

interface MercadoPagoTokenBody {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  user_id?: number | string;
}

interface MercadoPagoUserBody {
  nickname?: string;
  email?: string;
}

function tokensFrom(runtime: IntegrationRuntime, body: MercadoPagoTokenBody): OAuthTokens {
  if (!body.access_token) throw new IntegrationHttpError('INVALID_RESPONSE', 200);
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? null,
    expiresAt:
      typeof body.expires_in === 'number' && body.expires_in > 0
        ? runtime.now() + body.expires_in * 1000
        : null,
    scopes: body.scope ?? null,
  };
}

function testMode(env: IntegrationEnv): boolean {
  return env.MP_TEST_MODE === '1';
}

/** Recusa definitiva do refresh token: o vendedor precisa entrar de novo. */
function refreshRefused(error: unknown): boolean {
  if (!(error instanceof IntegrationHttpError)) return false;
  if (error.code === 'UNAUTHORIZED') return true;
  const body = error.body as { error?: string; message?: string } | null;
  return error.code === 'CLIENT_ERROR' && (body?.error === 'invalid_grant' || error.status === 400);
}

/** Nome que o painel mostra da conta ligada; sem ele a ligação continua valendo. */
async function accountLabel(runtime: IntegrationRuntime, token: string): Promise<string | null> {
  try {
    const { data } = await integrationFetch<MercadoPagoUserBody>(runtime, {
      provider: 'mercadopago',
      operation: 'users_me',
      url: `${MP_API}/users/me`,
      bearer: token,
      retries: 0,
    });
    return data?.nickname || data?.email || null;
  } catch {
    return null;
  }
}

export const mercadoPagoOAuthAdapter: OAuthProviderAdapter = {
  provider: 'mercadopago',
  isConfigured: (env) => Boolean(env.MP_CLIENT_ID && env.MP_CLIENT_SECRET && env.MP_WEBHOOK_SECRET),
  authorizeUrl(env, params) {
    const url = new URL(MP_AUTH_URL);
    url.search = new URLSearchParams({
      client_id: env.MP_CLIENT_ID ?? '',
      response_type: 'code',
      platform_id: 'mp',
      state: params.state,
      redirect_uri: params.redirectUri,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  },
  async exchangeCode(runtime, params) {
    const { data } = await integrationFetch<MercadoPagoTokenBody>(runtime, {
      provider: 'mercadopago',
      operation: 'exchange_code',
      method: 'POST',
      url: `${MP_API}/oauth/token`,
      json: {
        client_id: runtime.env.MP_CLIENT_ID,
        client_secret: runtime.env.MP_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: params.redirectUri,
        code_verifier: params.codeVerifier,
        ...(testMode(runtime.env) ? { test_token: true } : {}),
      },
    });
    const tokens = tokensFrom(runtime, data);
    const userId = data.user_id == null ? '' : String(data.user_id);
    if (!/^\d{1,20}$/.test(userId)) throw new IntegrationHttpError('INVALID_RESPONSE', 200);
    return {
      tokens,
      account: {
        externalAccountId: userId,
        displayLabel: await accountLabel(runtime, tokens.accessToken),
      },
    };
  },
  async refreshTokens(runtime, refreshToken) {
    try {
      const { data } = await integrationFetch<MercadoPagoTokenBody>(runtime, {
        provider: 'mercadopago',
        operation: 'refresh_token',
        method: 'POST',
        url: `${MP_API}/oauth/token`,
        json: {
          client_id: runtime.env.MP_CLIENT_ID,
          client_secret: runtime.env.MP_CLIENT_SECRET,
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        },
      });
      return { kind: 'renewed', tokens: tokensFrom(runtime, data) };
    } catch (error) {
      if (refreshRefused(error)) return { kind: 'revoked' };
      throw error;
    }
  },
};
