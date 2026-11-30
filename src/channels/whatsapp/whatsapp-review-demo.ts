import type { Env } from '../../shared/types';
import { whatsappGraphPost } from './whatsapp';

export function whatsAppReviewDemo(env: Env, workspaceId: string) {
  try {
    const value = JSON.parse(env.WA_REVIEW_DEMO ?? 'null');
    if (
      value?.workspaceId === workspaceId &&
      typeof value.phoneNumberId === 'string' &&
      /^\d{8,25}$/.test(value.phoneNumberId) &&
      typeof value.recipient === 'string' &&
      /^[1-9]\d{7,14}$/.test(value.recipient) &&
      typeof value.token === 'string' &&
      value.token.trim()
    ) {
      return {
        phoneNumberId: value.phoneNumberId as string,
        recipient: value.recipient as string,
        token: value.token.trim() as string,
      };
    }
  } catch {
    // A demonstração fica indisponível se o segredo estiver mal configurado.
  }
  return null;
}

export async function sendWhatsAppReviewDemo(
  env: Env,
  config: NonNullable<ReturnType<typeof whatsAppReviewDemo>>,
) {
  const result = await whatsappGraphPost(env, config.token, config.phoneNumberId, 'messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: config.recipient,
    type: 'template',
    template: { name: 'hello_world', language: { code: 'en_US' } },
  });
  const messageId = result.data?.messages?.[0]?.id;
  if (result.ok && typeof messageId === 'string' && messageId) return { messageId };
  const code = result.data?.error?.code;
  return { code: Number.isInteger(code) ? code : undefined };
}
