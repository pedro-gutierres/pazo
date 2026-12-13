import { AppError } from '../../shared/errors';
import { ensureWhatsAppConversation } from '../core/channel-conversations-repo';
import {
  findActiveWhatsAppContactById,
  findConnectedWhatsAppPhoneNumberId,
  searchActiveWhatsAppContacts,
} from './whatsapp-coexistence-repo';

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
