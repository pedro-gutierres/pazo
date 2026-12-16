import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';

// Contrato das integrações com serviços de fora. Roda no painel e no Worker: não importe nada
// que dependa do Worker.

/** Serviços que viram uma ligação em `integration_connections`. */
export const INTEGRATION_PROVIDERS = ['mercadopago', 'google_calendar', 'shopify'] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

/** Serviços que entram por login OAuth (a Shopify entra pelo endereço da loja). */
export const OAUTH_INTEGRATION_PROVIDERS = ['mercadopago', 'google_calendar'] as const;
export type OAuthIntegrationProvider = (typeof OAUTH_INTEGRATION_PROVIDERS)[number];

/** Todo `state` de OAuth do Pazo: canais (Instagram) e integrações. */
export type OAuthStateProvider = 'instagram' | OAuthIntegrationProvider;

export const CONNECTION_STATUSES = ['connected', 'needs_reconnect', 'disconnected'] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export function isIntegrationProvider(value: unknown): value is IntegrationProvider {
  return (INTEGRATION_PROVIDERS as readonly unknown[]).includes(value);
}

export function isOAuthIntegrationProvider(value: unknown): value is OAuthIntegrationProvider {
  return (OAUTH_INTEGRATION_PROVIDERS as readonly unknown[]).includes(value);
}

/** Serviços que aceitam ligação por pessoa do negócio (além da ligação do negócio). */
const PERSON_PROVIDERS: readonly IntegrationProvider[] = ['google_calendar'];

export function providerAllowsPerson(provider: IntegrationProvider): boolean {
  return PERSON_PROVIDERS.includes(provider);
}

const personId = v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))));

/** Pedido do painel para começar uma ligação: do negócio (sem pessoa) ou de uma pessoa. */
export const integrationConnectBody = v.object({
  person_id: personId,
  /** Caminho do painel para onde o login volta (ex.: `/ana/salao/conexoes`). */
  return_to: v.optional(v.pipe(v.string(), v.maxLength(300))),
});
export type IntegrationConnectInput = v.InferOutput<typeof integrationConnectBody>;

export const integrationDisconnectBody = v.object({ person_id: personId });
export type IntegrationDisconnectInput = v.InferOutput<typeof integrationDisconnectBody>;

/** Resultado do login que volta para o painel em `?integration_result=`. */
export const INTEGRATION_CONNECT_RESULTS = [
  'connected',
  'canceled',
  'failed',
  'missing_permission',
] as const;
export type IntegrationConnectResult = (typeof INTEGRATION_CONNECT_RESULTS)[number];

const noticeId = v.optional(v.union([v.string(), v.number()]));

/** Corpo do aviso do Mercado Pago: só o que serve para achar o pagamento (o resto é ignorado). */
export const mercadoPagoNoticeBody = v.looseObject({
  type: v.optional(v.string()),
  action: v.optional(v.string()),
  id: noticeId,
  user_id: noticeId,
  data: v.optional(v.looseObject({ id: noticeId })),
});

/** Ajustes do Mercado Pago no cartão de Conexões. */
export const mercadoPagoSettingsBody = v.object({
  max_installments: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(12)),
});
export type MercadoPagoSettingsInput = v.InferOutput<typeof mercadoPagoSettingsBody>;

/** Um serviço como o painel vê: só os configurados neste ambiente aparecem. */
export interface WorkspaceIntegration {
  provider: IntegrationProvider;
  status: ConnectionStatus;
  account: string | null;
  settings: MercadoPagoSettingsInput | null;
  /** Só no Google Agenda: cada pessoa com agenda e a ligação dela. */
  people?: IntegrationPerson[];
}

/** Ligação de uma pessoa do negócio com um serviço (ex.: a agenda do Google dela). */
export interface IntegrationPerson {
  person_id: number;
  name: string;
  status: ConnectionStatus;
  account: string | null;
}

const bodyLimit = 4096;

export const integrationRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/integrations',
    response: responseOf<{ integrations: WorkspaceIntegration[] }>(),
  }),
  /** Devolve o endereço do login do serviço. */
  connect: defineRoute({
    method: 'POST',
    path: '/api/integrations/:provider/connect',
    body: integrationConnectBody,
    bodyLimit,
    response: responseOf<{ url: string }>(),
  }),
  disconnect: defineRoute({
    method: 'POST',
    path: '/api/integrations/:provider/disconnect',
    body: integrationDisconnectBody,
    bodyLimit,
    response: responseOf<{ ok: true }>(),
  }),
  saveSettings: defineRoute({
    method: 'POST',
    path: '/api/integrations/:provider/settings',
    body: mercadoPagoSettingsBody,
    bodyLimit,
    response: responseOf<{ ok: true }>(),
  }),
};
