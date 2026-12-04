import * as v from 'valibot';

// Corpos das ações da conexão do WhatsApp. Roda no painel e no Worker: não importe nada que
// dependa do Worker. O esquema confere o formato; os identificadores da Meta, a tentativa em
// andamento e a senha são conferidos em `whatsapp-signup.ts`, com os códigos de erro do fluxo.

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
export const registrationPinBody = v.object({ currentPassword: v.optional(v.string()) });
