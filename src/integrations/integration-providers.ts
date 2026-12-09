// Registro dos adaptadores OAuth. Cada serviço entra aqui na sua etapa (Mercado Pago, Google
// Agenda) e só aparece quando as variáveis dele existem.
import type { IntegrationEnv, OAuthProviderAdapter } from './integration-provider';
import type { OAuthIntegrationProvider } from './integrations-contract';
import { googleCalendarOAuthAdapter } from './google-calendar-oauth';
import { mercadoPagoOAuthAdapter } from './mercadopago-oauth';

const OAUTH_ADAPTERS: Partial<Record<OAuthIntegrationProvider, OAuthProviderAdapter>> = {
  mercadopago: mercadoPagoOAuthAdapter,
  google_calendar: googleCalendarOAuthAdapter,
};

/** Adaptador do serviço, só quando ele está configurado neste ambiente. */
export function configuredOAuthAdapter(
  env: IntegrationEnv,
  provider: OAuthIntegrationProvider,
): OAuthProviderAdapter | null {
  const adapter = OAUTH_ADAPTERS[provider];
  return adapter?.isConfigured(env) ? adapter : null;
}
