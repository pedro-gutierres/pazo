import type { InstagramInboundJob } from '../shared/types';

export interface StoredMedia {
  key: string;
  mime: string;
  type: string;
  position?: number;
}

export interface ChannelConversation {
  id: string;
  tenant_id: string;
  channel: string;
  channel_account_id: number;
  external_contact_id: string;
  contact_name: string | null;
  contact_username: string | null;
  ai_paused: number;
  returning_customer: number;
  last_inbound_msg_id: number | null;
  reply_scheduled_for: number | null;
  handoff_reason: string | null;
  handoff_at: string | null;
  reply_epoch: number;
  tracking_text_seen: number;
}

export async function ensureChannelAccount(db: D1Database, tenantId: string, channel: string, externalAccountId: string): Promise<number> {
  if (!channel || !externalAccountId) throw new Error('Conta de canal inválida.');
  await db.prepare(`INSERT OR IGNORE INTO channel_accounts(tenant_id,channel,external_account_id,status)
    VALUES(?1,?2,?3,CASE WHEN ?2='whatsapp' THEN 'connected' ELSE 'disconnected' END)`).bind(tenantId,channel,externalAccountId).run();
  const row = await db.prepare('SELECT id FROM channel_accounts WHERE tenant_id=?1 AND channel=?2 AND external_account_id=?3')
    .bind(tenantId,channel,externalAccountId).first<{id:number}>();
  if (!row) throw new Error('Conta de canal indisponível.');
  return row.id;
}

export async function ensureConversation(db: D1Database, tenantId: string, channel: string, externalAccountId: string, contactId: string, contactName?: string): Promise<ChannelConversation> {
  if (!contactId?.trim()) throw new Error('Contato inválido.');
  const accountId = await ensureChannelAccount(db,tenantId,channel,externalAccountId);
  await db.prepare(`INSERT OR IGNORE INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_name,tracking_inbound_seen,tracking_text_seen)
    VALUES(?1,?2,?3,?4,?5,?6,0,0)`).bind(crypto.randomUUID(),tenantId,channel,accountId,contactId,contactName ?? null).run();
  const row = await db.prepare(`SELECT id,tenant_id,channel,channel_account_id,external_contact_id,contact_name,contact_username,ai_paused,returning_customer,last_inbound_msg_id,reply_scheduled_for,handoff_reason,handoff_at,reply_epoch,tracking_text_seen
    FROM conversations WHERE tenant_id=?1 AND channel=?2 AND channel_account_id=?3 AND external_contact_id=?4`)
    .bind(tenantId,channel,accountId,contactId).first<ChannelConversation>();
  if (!row) throw new Error('Conversa indisponível.');
  return row;
}

export async function ensureInstagramConversation(db: D1Database, job: InstagramInboundJob) {
  await db.prepare(`INSERT OR IGNORE INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id)
    SELECT ?1,a.tenant_id,a.channel,a.id,?2 FROM channel_accounts a JOIN tenants t ON t.id=a.tenant_id
    WHERE a.id=?3 AND a.tenant_id=?4 AND a.channel='instagram' AND a.status='connected'
      AND a.connection_version=?5 AND a.external_account_id=?6 AND t.active=1`)
    .bind(crypto.randomUUID(),job.externalContactId,job.channelAccountId,job.tenantId,job.connectionVersion,job.externalAccountId).run();
  return db.prepare(`SELECT c.* FROM conversations c JOIN channel_accounts a ON a.id=c.channel_account_id
    WHERE c.channel='instagram' AND c.tenant_id=?1 AND c.channel_account_id=?2 AND c.external_contact_id=?3
      AND a.status='connected' AND a.connection_version=?4`)
    .bind(job.tenantId,job.channelAccountId,job.externalContactId,job.connectionVersion).first<ChannelConversation>();
}

export async function setInstagramContact(db: D1Database, conversation: ChannelConversation, name: string | null, username: string | null) {
  await db.prepare(`UPDATE conversations SET contact_name=?1,contact_username=?2
    WHERE id=?3 AND tenant_id=?4 AND channel='instagram' AND contact_name IS NULL`)
    .bind(name || username || conversation.external_contact_id,username,conversation.id,conversation.tenant_id).run();
}

export async function lastInstagramInboundMs(db: D1Database, conversationId: string, tenantId: string) {
  const timestamp = await db.prepare(`SELECT provider_received_at FROM messages
    WHERE tenant_id=?1 AND conversation_id=?2 AND channel='instagram' AND direction='in'
      AND provider_received_at IS NOT NULL ORDER BY provider_received_at DESC LIMIT 1`)
    .bind(tenantId,conversationId).first<string>('provider_received_at');
  return timestamp ? Date.parse(timestamp) : 0;
}

export async function conversationForTenant(db: D1Database, tenantId: string, channel: string, conversationId: string): Promise<ChannelConversation | null> {
  return db.prepare(`SELECT id,tenant_id,channel,channel_account_id,external_contact_id,contact_name,contact_username,ai_paused,returning_customer,last_inbound_msg_id,reply_scheduled_for,handoff_reason,handoff_at,reply_epoch,tracking_text_seen
    FROM conversations WHERE id=?1 AND tenant_id=?2 AND channel=?3`).bind(conversationId,tenantId,channel).first<ChannelConversation>();
}

export async function claimChannelInbound(db: D1Database, conversation: ChannelConversation, externalMessageId: string, body: string | null, contactName?: string): Promise<'new'|'retry'|'done'> {
  if (!externalMessageId) throw new Error('Identificador de mensagem obrigatório.');
  if (contactName) await db.prepare('UPDATE conversations SET contact_name=?1 WHERE id=?2 AND tenant_id=?3')
    .bind(contactName, conversation.id, conversation.tenant_id).run();
  const r = await db.prepare(`INSERT OR IGNORE INTO messages
    (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,contact_wa_id,contact_name,direction,external_message_id,wa_message_id,body)
    VALUES(?1,?2,?3,?4,?5,?6,?7,'in',?8,?9,?10)`)
    .bind(conversation.tenant_id,conversation.channel,conversation.channel_account_id,conversation.id,conversation.external_contact_id,
      conversation.channel==='whatsapp'?conversation.external_contact_id:null,contactName ?? null,externalMessageId,
      conversation.channel==='whatsapp'?externalMessageId:null,body).run();
  if ((r.meta?.changes ?? 0) === 1) return 'new';
  const row = await db.prepare('SELECT status FROM messages WHERE channel_account_id=?1 AND external_message_id=?2')
    .bind(conversation.channel_account_id,externalMessageId).first<{status:string}>();
  return row?.status === 'answered' ? 'done' : 'retry';
}

export async function channelMessages(db: D1Database, tenantId: string, channel: string, conversationId: string, beforeId?: number) {
  const conversation = await conversationForTenant(db,tenantId,channel,conversationId);
  if (!conversation) return null;
  if (channel === 'whatsapp') {
    const [page, latest] = await Promise.all([
      db.prepare(`SELECT id,tenant_id,channel,conversation_id,external_contact_id,contact_name,direction,body,status,
        media_key,media_mime,media_type,created_at,wa_origin FROM messages m
        WHERE m.tenant_id=?1 AND m.channel='whatsapp' AND m.conversation_id=?2 AND (?3 IS NULL OR
          (julianday(m.created_at),m.id)<(SELECT julianday(created_at),id FROM messages
            WHERE id=?3 AND tenant_id=?1 AND conversation_id=?2))
        ORDER BY julianday(m.created_at) DESC,m.id DESC LIMIT 101`)
        .bind(tenantId,conversationId,beforeId ?? null).all<{ id: number }>(),
      db.prepare('SELECT MAX(id) AS latest_id FROM messages WHERE tenant_id=?1 AND conversation_id=?2')
        .bind(tenantId,conversationId).first<number>('latest_id'),
    ]);
    const messages = page.results.slice(0, 100).reverse();
    const { tracking_text_seen: _, ...publicConversation } = conversation;
    return { conversation: publicConversation, messages, latest_id: latest ?? 0,
      before: page.results.length > 100 ? messages[0].id : null };
  }
  const { results } = await db.prepare(`SELECT id,tenant_id,channel,conversation_id,external_contact_id,contact_name,direction,body,status,media_key,media_mime,media_type,created_at
    FROM messages WHERE tenant_id=?1 AND channel=?2 AND conversation_id=?3 ORDER BY id DESC LIMIT 100`)
    .bind(tenantId,channel,conversationId).all<{ id: number }>();
  const { tracking_text_seen: _, ...publicConversation } = conversation;
  const { results: files } = await db.prepare(`SELECT a.message_id,a.position,a.media_mime,a.media_type
    FROM message_attachments a JOIN messages m ON m.id=a.message_id
    WHERE m.tenant_id=?1 AND m.channel='instagram' AND m.conversation_id=?2
      AND m.id>=(SELECT COALESCE(MIN(id),0) FROM (SELECT id FROM messages
        WHERE tenant_id=?1 AND channel='instagram' AND conversation_id=?2 ORDER BY id DESC LIMIT 100))
    ORDER BY a.position`).bind(tenantId,conversationId).all<{ message_id: number; position: number; media_mime: string; media_type: string }>();
  const attachments = new Map<number, typeof files>();
  for (const file of files) {
    const current = attachments.get(file.message_id) || [];
    current.push(file);
    attachments.set(file.message_id,current);
  }
  return { conversation: publicConversation, messages: results.reverse().map(message => ({
    ...message, attachments: attachments.get(message.id) || [],
  })) };
}

export async function listChannelConversations(db: D1Database, tenantId: string, channel: string, tracking = false) {
  const trackingFields = tracking ? ',c.attribution_source,c.attribution_campaign,c.attributed_at,c.ctwa_clid IS NOT NULL AS has_ctwa_clid' : '';
  const { results } = await db.prepare(`SELECT c.id,c.channel,c.channel_account_id,a.external_account_id,c.external_contact_id,COALESCE(wc.name,c.contact_name) AS contact_name,COALESCE(wc.username,c.contact_username) AS contact_username,c.ai_paused,c.returning_customer,c.handoff_reason,c.handoff_at,
    CASE WHEN c.channel='instagram' THEN a.status='connected' AND a.access_token_enc IS NOT NULL
      ELSE t.phone_number_id=a.external_account_id AND t.wa_health_status<>'disconnected'
        AND (t.wa_connection_mode IS NULL OR c.external_contact_id NOT GLOB '*[^0-9]*') END AS can_send,
    m.id AS latest_message_id,m.body AS last_body,m.direction AS last_direction,m.created_at AS last_created_at,
    (SELECT count(*) FROM messages x WHERE x.conversation_id=c.id) AS message_count${trackingFields}
    FROM conversations c JOIN channel_accounts a ON a.id=c.channel_account_id JOIN tenants t ON t.id=c.tenant_id
    LEFT JOIN whatsapp_contacts wc ON c.channel='whatsapp' AND wc.tenant_id=c.tenant_id
      AND wc.phone_number_id=a.external_account_id AND wc.contact_id=c.external_contact_id AND wc.removed=0
    LEFT JOIN messages m ON m.id=(SELECT id FROM messages x WHERE x.conversation_id=c.id
      ORDER BY julianday(x.created_at) DESC,x.id DESC LIMIT 1)
    WHERE c.tenant_id=?1 AND c.channel=?2 ORDER BY julianday(m.created_at) DESC,m.id DESC`)
    .bind(tenantId,channel).all();
  return results;
}

export async function channelSyncState(db: D1Database, tenantId: string, channel: string, conversationId?: string) {
  if (conversationId && !await conversationForTenant(db,tenantId,channel,conversationId)) return null;
  const row = await db.prepare(`SELECT COALESCE(MAX(id),0) AS latest_id,
    COALESCE(MAX(CASE WHEN conversation_id=?3 THEN id ELSE 0 END),0) AS active_latest_id,
    COUNT(CASE WHEN conversation_id=?3 AND (direction='in' OR wa_origin='business_app' OR wa_origin='history') AND media_type IS NOT NULL AND media_prepared=1 THEN 1 END) AS active_media_ready
    FROM messages WHERE tenant_id=?1 AND channel=?2`).bind(tenantId,channel,conversationId ?? '').first<{latest_id:number;active_latest_id:number;active_media_ready:number}>();
  return row ?? { latest_id: 0, active_latest_id: 0, active_media_ready: 0 };
}

export async function setChannelAiPaused(db: D1Database, tenantId: string, channel: string, conversationId: string, paused: boolean): Promise<boolean> {
  const statements = [db.prepare(`UPDATE conversations SET ai_paused=?1,
      reply_scheduled_for=CASE WHEN ?1=1 OR ai_paused=1 THEN NULL ELSE reply_scheduled_for END,
      reply_epoch=reply_epoch+CASE WHEN ?1=1 OR ai_paused=1 THEN 1 ELSE 0 END,
      handoff_reason=CASE WHEN ?1=0 THEN NULL ELSE handoff_reason END,
      handoff_at=CASE WHEN ?1=0 THEN NULL ELSE handoff_at END,updated_at=datetime('now')
      WHERE id=?2 AND tenant_id=?3 AND channel=?4`).bind(paused?1:0,conversationId,tenantId,channel)];
  if (paused) {
    statements.push(db.prepare(`UPDATE messages SET status='answered'
      WHERE conversation_id=?1 AND tenant_id=?2 AND channel=?3 AND direction='in' AND status='received'`)
      .bind(conversationId,tenantId,channel));
  }
  const [result] = await db.batch(statements);
  return result.meta.changes === 1;
}

export async function setReturningCustomer(db: D1Database, tenantId: string, channel: string, conversationId: string, returning: boolean) {
  const result = await db.prepare(`UPDATE conversations SET returning_customer=?1
    WHERE id=?2 AND tenant_id=?3 AND channel=?4`).bind(Number(returning), conversationId, tenantId, channel).run();
  return result.meta.changes === 1;
}

export async function clearChannelConversation(db: D1Database, tenantId: string, channel: string, conversationId: string): Promise<string[] | null> {
  if (!await conversationForTenant(db,tenantId,channel,conversationId)) return null;
  const [media] = await db.batch<{ media_key: string }>([
    db.prepare(`SELECT media_key FROM messages WHERE tenant_id=?1 AND channel=?2 AND conversation_id=?3 AND media_key IS NOT NULL
      UNION SELECT a.media_key FROM message_attachments a JOIN messages m ON m.id=a.message_id
        WHERE m.tenant_id=?1 AND m.channel=?2 AND m.conversation_id=?3`).bind(tenantId,channel,conversationId),
    db.prepare('UPDATE conversations SET reply_scheduled_for=NULL,last_inbound_msg_id=NULL,followup_anchor_msg_id=NULL,reply_epoch=reply_epoch+1 WHERE id=?1 AND tenant_id=?2 AND channel=?3')
      .bind(conversationId,tenantId,channel),
    db.prepare(`UPDATE followup_jobs SET status='canceled',cancel_reason='history_cleared',updated_at=?3,lease_token=NULL,lease_until=0
      WHERE tenant_id=?1 AND conversation_id=?2 AND status IN ('pending','processing') AND sending_at IS NULL`)
      .bind(tenantId,conversationId,Date.now()),
    db.prepare('DELETE FROM messages WHERE tenant_id=?1 AND channel=?2 AND conversation_id=?3').bind(tenantId,channel,conversationId),
  ]);
  return media.results.map(x=>x.media_key);
}

export async function channelAccountExternalId(db: D1Database, tenantId: string, accountId: number): Promise<string | null> {
  const row = await db.prepare('SELECT external_account_id FROM channel_accounts WHERE id=?1 AND tenant_id=?2')
    .bind(accountId, tenantId).first<{ external_account_id: string }>();
  return row?.external_account_id ?? null;
}

export async function saveHumanChannelOutbound(db: D1Database, conversation: ChannelConversation, text: string | null,
  externalMessageId: string, media?: StoredMedia): Promise<void> {
  await db.prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,contact_wa_id,direction,
    wa_message_id,external_message_id,body,status,media_key,media_mime,media_type,media_prepared)
    VALUES(?1,?2,?3,?4,?5,?6,'out',?7,?8,?9,'human',?10,?11,?12,1)`)
    .bind(conversation.tenant_id, conversation.channel, conversation.channel_account_id, conversation.id,
      conversation.external_contact_id, conversation.channel === 'whatsapp' ? conversation.external_contact_id : null,
      conversation.channel === 'whatsapp' ? externalMessageId : null, externalMessageId, text,
      media?.key ?? null, media?.mime ?? null, media?.type ?? null).run();
}
