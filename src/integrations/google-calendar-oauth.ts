// Google Agenda: login da pessoa (código de autorização + PKCE, acesso contínuo) e renovação.
// Pede só `calendar.events.owned`: criar e mudar eventos nas agendas da própria pessoa e ler
// o ocupado delas (o Pazo pede ao Google só início e fim, nunca título ou detalhes).
import { integrationFetch, IntegrationHttpError } from './integration-http';
import {
  type IntegrationRuntime,
  OAuthConnectRefused,
  type OAuthProviderAdapter,
  type OAuthTokens,
} from './integration-provider';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned';
export const GOOGLE_CALENDAR_SCOPES = `openid email ${GOOGLE_CALENDAR_SCOPE}`;

interface GoogleTokenBody {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
}

interface GoogleIdentity {
  sub?: string;
  email?: string;
}

function tokensFrom(runtime: IntegrationRuntime, body: GoogleTokenBody): OAuthTokens {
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

/**
 * Quem entrou, lido do `id_token`. Ele chega direto do Google pela troca do código (canal TLS
 * com o segredo do Pazo), então dispensa conferir a assinatura.
 */
function identityFrom(idToken: string | undefined): GoogleIdentity {
  const payload = idToken?.split('.')[1];
  if (!payload) return {};
  try {
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json) as GoogleIdentity;
  } catch {
    return {};
  }
}

function refreshRefused(error: unknown): boolean {
  if (!(error instanceof IntegrationHttpError)) return false;
  if (error.code === 'UNAUTHORIZED') return true;
  const body = error.body as { error?: string } | null;
  return error.code === 'CLIENT_ERROR' && body?.error === 'invalid_grant';
}

export const googleCalendarOAuthAdapter: OAuthProviderAdapter = {
  provider: 'google_calendar',
  isConfigured: (env) => Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET),
  authorizeUrl(env, params) {
    const url = new URL(GOOGLE_AUTH_URL);
    url.search = new URLSearchParams({
      client_id: env.GOOGLE_OAUTH_CLIENT_ID ?? '',
      redirect_uri: params.redirectUri,
      response_type: 'code',
      scope: GOOGLE_CALENDAR_SCOPES,
      access_type: 'offline',
      prompt: 'consent',
      state: params.state,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  },
  async exchangeCode(runtime, params) {
    const { data } = await integrationFetch<GoogleTokenBody>(runtime, {
      provider: 'google_calendar',
      operation: 'exchange_code',
      method: 'POST',
      url: GOOGLE_TOKEN_URL,
      form: {
        client_id: runtime.env.GOOGLE_OAUTH_CLIENT_ID ?? '',
        client_secret: runtime.env.GOOGLE_OAUTH_CLIENT_SECRET ?? '',
        grant_type: 'authorization_code',
        code: params.code,
        code_verifier: params.codeVerifier,
        redirect_uri: params.redirectUri,
      },
    });
    const tokens = tokensFrom(runtime, data);
    // A tela do Google deixa desmarcar a agenda; sem ela a ligação não serve para nada.
    if (!(tokens.scopes ?? '').split(' ').includes(GOOGLE_CALENDAR_SCOPE))
      throw new OAuthConnectRefused('missing_permission');
    const identity = identityFrom(data.id_token);
    if (!identity.sub || !/^\d{1,40}$/.test(identity.sub))
      throw new IntegrationHttpError('INVALID_RESPONSE', 200);
    return {
      tokens,
      account: { externalAccountId: identity.sub, displayLabel: identity.email ?? null },
    };
  },
  async refreshTokens(runtime, refreshToken) {
    try {
      const { data } = await integrationFetch<GoogleTokenBody>(runtime, {
        provider: 'google_calendar',
        operation: 'refresh_token',
        method: 'POST',
        url: GOOGLE_TOKEN_URL,
        form: {
          client_id: runtime.env.GOOGLE_OAUTH_CLIENT_ID ?? '',
          client_secret: runtime.env.GOOGLE_OAUTH_CLIENT_SECRET ?? '',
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
  async revokeToken(runtime, token) {
    await integrationFetch(runtime, {
      provider: 'google_calendar',
      operation: 'revoke',
      method: 'POST',
      url: GOOGLE_REVOKE_URL,
      form: { token },
      retries: 0,
    });
  },
};
