import * as v from 'valibot';

// Corpos das ações da conexão do WhatsApp. Roda no painel e no Worker: não importe nada que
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

/** Corpo opcional de POST /api/channels/whatsapp/embedded-signup/start. */
export const whatsappSignupStartBody = v.strictObject({
  intent: v.optional(v.picklist(['add', 'reconnect'], 'Ação de conexão inválida.')),
  channelAccountId: v.optional(positiveInt),
  expectedConnectionVersion: v.optional(nonNegInt),
});
export type WhatsAppSignupStartInput = v.InferOutput<typeof whatsappSignupStartBody>;

/** Corpo de POST /api/channels/whatsapp/embedded-signup: a sessão devolvida pela janela da Meta. */
export const whatsappSignupBody = v.object({
  attempt_id: v.optional(v.string()),
  code: v.optional(v.string()),
  phone_number_id: v.optional(v.string()),
  messaging_account_ids: v.optional(v.array(v.string())),
  is_on_biz_app: v.optional(v.boolean()),
});
export type WhatsAppSignupInput = v.InferOutput<typeof whatsappSignupBody>;

/** Corpo de POST /api/channels/whatsapp/registration-pin. */
export const registrationPinBody = v.object({
  currentPassword: v.optional(v.string()),
  channelAccountId: v.optional(positiveInt),
});
export type RegistrationPinInput = v.InferOutput<typeof registrationPinBody>;

/** Corpo opcional de POST /api/channels/whatsapp/disconnect. */
export const whatsappDisconnectBody = v.strictObject({
  channelAccountId: v.optional(positiveInt),
  expectedConnectionVersion: v.optional(nonNegInt),
});
export type WhatsAppDisconnectInput = v.InferOutput<typeof whatsappDisconnectBody>;
