export function whatsappContactPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const phone = value.trim().replace(/^\+/, '');
  return /^\d{1,15}$/.test(phone) ? phone : null;
}

export function whatsappBsuid(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Z]{2}\.(?:ENT\.)?[a-zA-Z0-9]{1,128}$/.test(value)
    ? value
    : null;
}

/** Endereço do contato da conversa: o identificador da Meta, o telefone ou o que veio na mensagem. */
export function conversationRecipient(conversation: {
  wa_contact_bsuid: string | null;
  wa_contact_phone: string | null;
  external_contact_id: string;
}) {
  return (
    conversation.wa_contact_bsuid ??
    conversation.wa_contact_phone ??
    conversation.external_contact_id
  );
}

/** Número conectado pelo cadastro da Meta só envia para telefone ou identificador válido. */
export const canReachRecipient = (
  account: { health_status?: string | null; connection_mode?: string | null },
  recipient: string,
) =>
  account.health_status !== 'disconnected' &&
  (!account.connection_mode ||
    Boolean(whatsappContactPhone(recipient) || whatsappBsuid(recipient)));

export function whatsappRecipient(address: string) {
  return whatsappBsuid(address) ? { recipient: address } : { to: address };
}
