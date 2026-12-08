// Registro dos adaptadores OAuth. Cada serviço entra aqui na sua etapa (Mercado Pago, Google
// Agenda) e só aparece quando as variáveis dele existem.
import type { IntegrationEnv, OAuthProviderAdapter } from './integration-provider';
import type { OAuthIntegrationProvider } from './integrations-contract';

const OAUTH_ADAPTERS: Partial<Record<OAuthIntegrationProvider, OAuthProviderAdapter>> = {};

/** Adaptador do serviço, só quando ele está configurado neste ambiente. */
export function configuredOAuthAdapter(
  env: IntegrationEnv,
  provider: OAuthIntegrationProvider,
): OAuthProviderAdapter | null {
  const adapter = OAUTH_ADAPTERS[provider];
  return adapter?.isConfigured(env) ? adapter : null;
}
