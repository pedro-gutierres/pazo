import { AppError } from '../../shared/errors';
import type { ConversationServiceResult } from '../core/conversations-service';
import { whatsappBsuid, whatsappContactPhone } from './whatsapp-address';
import {
  findActiveWhatsAppContactById,
  findConnectedWhatsAppPhoneNumberId,
  searchActiveWhatsAppContacts,
} from './whatsapp-coexistence-repo';
import { ensureWhatsAppConversation } from './whatsapp-conversations-repo';

export async function searchWhatsAppContacts(db: D1Database, tenantId: string, query: string) {
  const normalized = query.trim().slice(0, 128);
  if (normalized.length < 2) return [];
  return searchActiveWhatsAppContacts(
    db,
    tenantId,
    normalized.replace(/^@/, ''),
    normalized.replace(/\D/g, ''),
  );
}

export async function openWhatsAppPhone(
  db: D1Database,
  tenantId: string,
  phone: string,
  channelAccountId?: number,
) {
  const resolved = await findConnectedWhatsAppPhoneNumberId(db, tenantId, channelAccountId);
  if (resolved.status === 'ambiguous') {
    throw new AppError(400, 'CONNECTION_ID_REQUIRED', 'Escolha o WhatsApp para abrir a conversa.');
  }
  if (resolved.status !== 'ok') return null;
  return ensureWhatsAppConversation(db, tenantId, resolved.phoneNumberId, { address: phone });
}

export async function openWhatsAppContact(
  db: D1Database,
  tenantId: string,
  contactId: string,
  channelAccountId?: number,
) {
  const resolved = await findActiveWhatsAppContactById(db, tenantId, contactId, channelAccountId);
  if (resolved.status === 'ambiguous') {
    throw new AppError(400, 'CONNECTION_ID_REQUIRED', 'Escolha o WhatsApp para abrir o contato.');
  }
  if (resolved.status !== 'ok') return null;
  const { contact } = resolved;
  return ensureWhatsAppConversation(db, tenantId, contact.phone_number_id, {
    address: contact.phone ?? contact.contact_id,
    bsuid: contact.bsuid,
    name: contact.name,
    username: contact.username,
  });
}

export async function searchChannelWhatsAppContacts(
  db: D1Database,
  tenantId: string,
  query: string,
) {
  return { contacts: await searchWhatsAppContacts(db, tenantId, query) };
}

export async function openWhatsAppConversation(
  db: D1Database,
  tenantId: string,
  input: { contact_id?: string; phone?: string; channel_account_id?: number },
): Promise<ConversationServiceResult<{ conversation_id: string }>> {
  const { contact_id, phone, channel_account_id } = input;
  try {
    const address = whatsappContactPhone(
      phone !== undefined && /^[+\d(). -]+$/.test(phone) ? phone.replace(/\D/g, '') : null,
    );
    if (phone !== undefined) {
      if (!address || contact_id !== undefined) {
        return { ok: false, status: 400, error: 'Informe um telefone ou contato válido.' };
      }
      const conversation = await openWhatsAppPhone(db, tenantId, address, channel_account_id);
      return conversation
        ? { ok: true, data: { conversation_id: conversation.id } }
        : { ok: false, status: 404, error: 'Conecte o WhatsApp para abrir a conversa.' };
    }
    if (
      contact_id === undefined ||
      !(whatsappBsuid(contact_id) || /^[A-Za-z0-9._:-]{1,128}$/.test(contact_id))
    ) {
      return { ok: false, status: 400, error: 'Informe um telefone ou contato válido.' };
    }
    const conversation = await openWhatsAppContact(db, tenantId, contact_id, channel_account_id);
    return conversation
      ? { ok: true, data: { conversation_id: conversation.id } }
      : { ok: false, status: 404, error: 'Contato indisponível.' };
  } catch (error) {
    if (error instanceof AppError) throw error;
    return { ok: false, status: 400, error: 'Não foi possível abrir o contato.' };
  }
}
