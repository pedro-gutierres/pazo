import * as v from 'valibot';
import { defineRoute, positiveIntegerQuery, responseOf } from '../../shared/api-contract';

// Rotas da conexão do Instagram usadas pelo painel. A volta do login da Meta (`/callback`) é uma
// página, não uma chamada do painel, e fica em `src/routes/instagram-connect-routes.ts`.

/**
 * Dois logins da Meta para a mesma conexão:
 * - `instagram`: configuração compatível com o Login do Instagram, para contas sem Página.
 * - `facebook`: configuração que pede a Página vinculada e `pages_show_list`. Sem a Página,
 *   a Meta pode não entregar as DMs de contas que têm Página (ver docs/meta-app-review.md).
 */
export const INSTAGRAM_LOGINS = ['instagram', 'facebook'] as const;
export type InstagramLogin = (typeof INSTAGRAM_LOGINS)[number];

/** Se a Página do Facebook vinculada foi compartilhada no login. */
export type InstagramLinkedPage = 'shared' | 'not_shared' | 'not_requested' | 'unknown';

export interface InstagramConnectionStatus {
  configured: boolean;
  logins: InstagramLogin[];
  linked_page: InstagramLinkedPage | null;
  status: 'connected' | 'disconnected' | 'error';
  username: string | null;
  display_name: string | null;
  connected_at: string | null;
  last_error: string | null;
}

export interface InstagramConnectionState {
  instagram: InstagramConnectionStatus;
  /** Conferências pedidas na consulta; servem ao diagnóstico, o painel não usa. */
  webhook?: { status: string };
  conversations?: { status: string };
  canConnectOAuth: boolean;
}

const invalidConnection = 'Conexão inválida.';
const accountIdQuery = v.optional(positiveIntegerQuery);

const instagramDisconnectBody = v.strictObject({
  channelAccountId: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1, invalidConnection))),
  expectedConnectionVersion: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(0, 'Versão inválida.')),
  ),
});

export const instagramConnectRoutes = {
  status: defineRoute({
    method: 'GET',
    path: '/api/channels/instagram/status',
    query: v.object({
      channelAccountId: accountIdQuery,
      verify_webhook: v.optional(v.string()),
      verify_contact: v.optional(v.string()),
    }),
    response: responseOf<InstagramConnectionState>(),
  }),
  /** Devolve o endereço do login da Meta. */
  start: defineRoute({
    method: 'GET',
    path: '/api/channels/instagram/connect/start',
    query: v.object({
      login: v.optional(v.string()),
      intent: v.optional(v.picklist(['add', 'reconnect'])),
      /** Tela para onde voltar; sem ela, Conexões. */
      returnTo: v.optional(v.picklist(['inicio'])),
      channelAccountId: accountIdQuery,
      expectedConnectionVersion: v.optional(
        v.pipe(v.string(), v.regex(/^\d{1,15}$/), v.transform(Number)),
      ),
    }),
    response: responseOf<{ url: string }>(),
  }),
  disconnect: defineRoute({
    method: 'POST',
    path: '/api/channels/instagram/disconnect',
    body: v.optional(instagramDisconnectBody),
    bodyLimit: 16 * 1024,
    response: responseOf<InstagramConnectionState>(),
  }),
};
