import { whatsappBsuid, whatsappContactPhone } from '../../src/channels';
import { ensureConversation as openConversation } from '../../src/channels/core/channel-conversations-repo';
import type { SupportedChannel } from '../../src/shared/types';

/** Abre a conversa de um contato; no Instagram, cria também a conta (desconectada) se faltar. */
export async function ensureConversation(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  externalAccountId: string,
  contactId: string,
  name?: string,
) {
  if (channel === 'whatsapp')
    return openConversation(db, tenantId, channel, externalAccountId, contactId, {
      phone: whatsappContactPhone(contactId),
      whatsappBsuid: whatsappBsuid(contactId),
      name,
    });
  await db
    .prepare(
      `INSERT OR IGNORE INTO channel_accounts(tenant_id,channel,external_account_id,status)
       VALUES(?1,?2,?3,'disconnected')`,
    )
    .bind(tenantId, channel, externalAccountId)
    .run();
  return openConversation(db, tenantId, channel, externalAccountId, contactId, {
    instagramId: contactId,
    name,
  });
}
