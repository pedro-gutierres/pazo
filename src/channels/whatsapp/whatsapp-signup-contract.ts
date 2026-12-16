import * as v from 'valibot';
import { defineRoute, responseOf } from '../../shared/api-contract';
import type { WhatsAppConnectionStatus } from '../../shared/types';

// Rotas da conexão do WhatsApp. Roda no painel e no Worker: não importe nada que
// dependa do Worker. O esquema confere o formato; os identificadores da Meta, a tentativa em
// andamento e a senha são conferidos em `whatsapp-signup.ts`, com os códigos de erro do fluxo.

const positiveInt = v.pipe(
  v.number('Conexão inválida.'),
  v.integer('Conexão inválida.'),
  v.minValue(1, 'Conexão inválida.'),
);

const nonNegInt = v.pipe(
  v.number('Versão da conexão inválida.'),
  v.integer('Versão da conexão inválida.'),
  v.minValue(0, 'Versão da conexão inválida.'),
);

const whatsappSignupStartBody = v.strictObject({
  intent: v.optional(v.picklist(['add', 'reconnect'], 'Ação de conexão inválida.')),
  channelAccountId: v.optional(positiveInt),
  expectedConnectionVersion: v.optional(nonNegInt),
});
export type WhatsAppSignupStartInput = v.InferOutput<typeof whatsappSignupStartBody>;

/** A sessão devolvida pela janela da Meta. */
const whatsappSignupBody = v.object({
  attempt_id: v.optional(v.string()),
  code: v.optional(v.string()),
  phone_number_id: v.optional(v.string()),
  messaging_account_ids: v.optional(v.array(v.string())),
  is_on_biz_app: v.optional(v.boolean()),
});
export type WhatsAppSignupInput = v.InferOutput<typeof whatsappSignupBody>;

const registrationPinBody = v.object({
  currentPassword: v.optional(v.string()),
  channelAccountId: v.optional(positiveInt),
});

const whatsappDisconnectBody = v.strictObject({
  channelAccountId: v.optional(positiveInt),
  expectedConnectionVersion: v.optional(nonNegInt),
});
export type WhatsAppDisconnectInput = v.InferOutput<typeof whatsappDisconnectBody>;

const bodyLimit = 16 * 1024;

interface WhatsAppConnectionChange {
  success: true;
  whatsapp: WhatsAppConnectionStatus;
}

export const whatsappConnectRoutes = {
  status: defineRoute({
    method: 'GET',
    path: '/api/channels/whatsapp/status',
    response: responseOf<{
      whatsapp: WhatsAppConnectionStatus;
      canManageWorkspace: boolean;
      canConnectOAuth: boolean;
      reviewDemo: { recipientEnd: string } | null;
    }>(),
  }),
  startSignup: defineRoute({
    method: 'POST',
    path: '/api/channels/whatsapp/embedded-signup/start',
    body: v.optional(whatsappSignupStartBody),
    bodyLimit,
    response: responseOf<{ attempt_id: string }>(),
  }),
  finishSignup: defineRoute({
    method: 'POST',
    path: '/api/channels/whatsapp/embedded-signup',
    body: whatsappSignupBody,
    bodyLimit,
    response: responseOf<WhatsAppConnectionChange>(),
  }),
  revealPin: defineRoute({
    method: 'POST',
    path: '/api/channels/whatsapp/registration-pin',
    body: registrationPinBody,
    bodyLimit,
    response: responseOf<{ pin: string }>(),
  }),
  disconnect: defineRoute({
    method: 'POST',
    path: '/api/channels/whatsapp/disconnect',
    body: v.optional(whatsappDisconnectBody),
    bodyLimit,
    response: responseOf<WhatsAppConnectionChange>(),
  }),
  reviewDemo: defineRoute({
    method: 'POST',
    path: '/api/channels/whatsapp/review-demo',
    response: responseOf<{ messageId: string }>(),
  }),
};

/** Recusa do cadastro: diz se ainda há uma tentativa que pode continuar. */
export interface WhatsAppSignupFailure {
  error: string;
  code?: string;
  pending_signup_id?: string | null;
}
