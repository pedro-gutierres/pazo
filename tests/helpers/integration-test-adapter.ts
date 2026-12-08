import {
  integrationFetch,
  IntegrationHttpError,
  type IntegrationRuntime,
  type OAuthProviderAdapter,
  type OAuthTokens,
} from '../../src/integrations';

// Adaptador de teste da base de integrações: segue o desenho de um serviço OAuth real
// (código + PKCE, renovação que troca o refresh token, revogação) num endereço fictício.

export const TEST_AUTH = 'https://auth.servico.test';

interface TokenBody {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  account?: { id: string; label: string };
}

function tokens(runtime: IntegrationRuntime, body: TokenBody): OAuthTokens {
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? null,
    expiresAt: body.expires_in ? runtime.now() + body.expires_in * 1000 : null,
    scopes: body.scope ?? null,
  };
}

export const testOAuthAdapter: OAuthProviderAdapter = {
  provider: 'google_calendar',
  isConfigured: () => true,
  authorizeUrl(_env, params) {
    const url = new URL(`${TEST_AUTH}/authorize`);
    url.search = new URLSearchParams({
      client_id: 'cliente-teste',
      redirect_uri: params.redirectUri,
      state: params.state,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  },
  async exchangeCode(runtime, params) {
    const { data } = await integrationFetch<TokenBody>(runtime, {
      provider: 'test',
      operation: 'exchange_code',
      method: 'POST',
      url: `${TEST_AUTH}/token`,
      form: {
        grant_type: 'authorization_code',
        code: params.code,
        code_verifier: params.codeVerifier,
        redirect_uri: params.redirectUri,
      },
    });
    return {
      tokens: tokens(runtime, data),
      account: { externalAccountId: data.account!.id, displayLabel: data.account!.label },
    };
  },
  async refreshTokens(runtime, refreshToken) {
    try {
      const { data } = await integrationFetch<TokenBody>(runtime, {
        provider: 'test',
        operation: 'refresh_token',
        method: 'POST',
        url: `${TEST_AUTH}/token`,
        form: { grant_type: 'refresh_token', refresh_token: refreshToken },
      });
      return { kind: 'renewed', tokens: tokens(runtime, data) };
    } catch (error) {
      if (
        error instanceof IntegrationHttpError &&
        (error.body as { error?: string } | null)?.error === 'invalid_grant'
      )
        return { kind: 'revoked' };
      throw error;
    }
  },
  async revokeToken(runtime, token) {
    await integrationFetch(runtime, {
      provider: 'test',
      operation: 'revoke',
      method: 'POST',
      url: `${TEST_AUTH}/revoke`,
      form: { token },
    });
  },
};
