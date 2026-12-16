// Conversas do Instagram: abertura pela DM, nome do contato, última DM recebida e anexos.
import { ensureContact, updateContactNameStatement } from '../../contacts';
import type { InstagramInboundJob } from '../../shared/types';
import {
  type ChannelConversation,
  conversationFields,
  conversationOnConnectedAccountSql,
} from '../core/channel-conversations-repo';

export async function ensureInstagramConversation(db: D1Database, job: InstagramInboundJob) {
  const activeAccount = await db
    .prepare(`SELECT a.id FROM channel_accounts a JOIN tenants t ON t.id=a.tenant_id
    WHERE a.id=?1 AND a.tenant_id=?2 AND a.channel='instagram' AND a.status='connected'
      AND a.connection_version=?3 AND a.external_account_id=?4 AND t.active=1`)
    .bind(job.channelAccountId, job.tenantId, job.connectionVersion, job.externalAccountId)
    .first<{ id: number }>();
  if (!activeAccount) return null;
  const contactRecord = await ensureContact(db, job.tenantId, {
    instagramId: job.externalContactId,
  });
  await db
    .prepare(`INSERT OR IGNORE INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id,tracking_inbound_seen,tracking_text_seen)
    SELECT ?1,a.tenant_id,a.channel,a.id,?2,?7,0,0 FROM channel_accounts a JOIN tenants t ON t.id=a.tenant_id
    WHERE a.id=?3 AND a.tenant_id=?4 AND a.channel='instagram' AND a.status='connected'
      AND a.connection_version=?5 AND a.external_account_id=?6 AND t.active=1`)
    .bind(
      crypto.randomUUID(),
      job.externalContactId,
      job.channelAccountId,
      job.tenantId,
      job.connectionVersion,
      job.externalAccountId,
      contactRecord.id,
    )
    .run();
  return db
    .prepare(`SELECT ${conversationFields} FROM conversations c
    JOIN channel_accounts a ON a.id=c.channel_account_id
    LEFT JOIN contacts ct ON ct.id=c.contact_id
    WHERE c.channel='instagram' AND c.tenant_id=?1 AND c.channel_account_id=?2 AND c.external_contact_id=?3
      AND a.status='connected' AND a.connection_version=?4`)
    .bind(job.tenantId, job.channelAccountId, job.externalContactId, job.connectionVersion)
    .first<ChannelConversation>();
}

export async function setInstagramContact(
  db: D1Database,
  conversation: ChannelConversation,
  name: string | null,
  username: string | null,
) {
  const resolvedName = name || username || null; // sem nome: o painel mostra o número e tenta de novo
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE conversations SET contact_username=COALESCE(contact_username,?1)
      WHERE id=?2 AND tenant_id=?3 AND channel='instagram'`)
      .bind(username, conversation.id, conversation.tenant_id),
  ];
  if (conversation.contact_id && resolvedName) {
    statements.push(
      updateContactNameStatement(
        db,
        conversation.tenant_id,
        conversation.contact_id,
        resolvedName,
        true,
      ),
    );
  }
  await db.batch(statements);
}

export async function lastInstagramInboundMs(
  db: D1Database,
  conversationId: string,
  tenantId: string,
) {
  const timestamp = await db
    .prepare(`SELECT provider_received_at FROM messages
    WHERE tenant_id=?1 AND conversation_id=?2 AND channel='instagram' AND direction='in'
      AND provider_received_at IS NOT NULL ORDER BY provider_received_at DESC LIMIT 1`)
    .bind(tenantId, conversationId)
    .first<string>('provider_received_at');
  return timestamp ? Date.parse(timestamp) : 0;
}

/** Anexo de uma mensagem do Instagram (que pode ter vários), pela posição. */
export function getInstagramAttachmentForTenant(
  db: D1Database,
  tenantId: string,
  msgId: number,
  position: number,
  scope?: { conversationId?: string; channelAccountId?: number },
) {
  return db
    .prepare(`SELECT a.media_key,a.media_mime
      FROM message_attachments a
      JOIN messages m ON m.id=a.message_id
      JOIN conversations c
        ON c.id=m.conversation_id
       AND c.tenant_id=m.tenant_id
       AND c.channel_account_id=m.channel_account_id
      WHERE m.tenant_id=?1 AND m.channel='instagram' AND m.id=?2 AND a.position=?3
        AND ${conversationOnConnectedAccountSql('c')}
        AND (?4 IS NULL OR m.conversation_id=?4)
        AND (?5 IS NULL OR m.channel_account_id=?5)`)
    .bind(tenantId, msgId, position, scope?.conversationId ?? null, scope?.channelAccountId ?? null)
    .first<{ media_key: string; media_mime: string }>();
}
