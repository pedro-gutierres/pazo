export interface ChannelConversation {
  id: string;
  tenant_id: string;
  channel: string;
  channel_account_id: number;
  external_contact_id: string;
  contact_name: string | null;
  ai_paused: number;
  last_inbound_msg_id: number | null;
  reply_scheduled_for: number | null;
  handoff_reason: string | null;
  handoff_at: string | null;
  reply_epoch: number;
  tracking_text_seen: number;
}

export async function ensureChannelAccount(db: D1Database, tenantId: string, channel: string, externalAccountId: string): Promise<number> {
  if (!channel || !externalAccountId) throw new Error('Conta de canal inválida.');
  await db.prepare(`INSERT OR IGNORE INTO channel_accounts(tenant_id,channel,external_account_id)
    VALUES(?1,?2,?3)`).bind(tenantId,channel,externalAccountId).run();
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
  const row = await db.prepare(`SELECT id,tenant_id,channel,channel_account_id,external_contact_id,contact_name,ai_paused,last_inbound_msg_id,reply_scheduled_for,handoff_reason,handoff_at,reply_epoch,tracking_text_seen
    FROM conversations WHERE tenant_id=?1 AND channel=?2 AND channel_account_id=?3 AND external_contact_id=?4`)
    .bind(tenantId,channel,accountId,contactId).first<ChannelConversation>();
  if (!row) throw new Error('Conversa indisponível.');
  return row;
}

export async function conversationForTenant(db: D1Database, tenantId: string, channel: string, conversationId: string): Promise<ChannelConversation | null> {
  return db.prepare(`SELECT id,tenant_id,channel,channel_account_id,external_contact_id,contact_name,ai_paused,last_inbound_msg_id,reply_scheduled_for,handoff_reason,handoff_at,reply_epoch,tracking_text_seen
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

export async function channelMessages(db: D1Database, tenantId: string, channel: string, conversationId: string) {
  const conversation = await conversationForTenant(db,tenantId,channel,conversationId);
  if (!conversation) return null;
  const { results } = await db.prepare(`SELECT id,tenant_id,channel,conversation_id,external_contact_id,contact_name,direction,body,status,media_key,media_mime,media_type,created_at
    FROM messages WHERE tenant_id=?1 AND channel=?2 AND conversation_id=?3 ORDER BY id DESC LIMIT 100`)
    .bind(tenantId,channel,conversationId).all();
  const { tracking_text_seen: _, ...publicConversation } = conversation;
  return { conversation: publicConversation, messages: results.reverse() };
}

export async function listChannelConversations(db: D1Database, tenantId: string, channel: string, tracking = false) {
  const trackingFields = tracking ? ',c.attribution_source,c.attribution_campaign,c.attributed_at,c.ctwa_clid IS NOT NULL AS has_ctwa_clid' : '';
  const { results } = await db.prepare(`SELECT c.id,c.channel,c.channel_account_id,a.external_account_id,c.external_contact_id,c.contact_name,c.ai_paused,c.handoff_reason,c.handoff_at,
    m.id AS latest_message_id,m.body AS last_body,m.direction AS last_direction,m.created_at AS last_created_at,
    (SELECT count(*) FROM messages x WHERE x.conversation_id=c.id) AS message_count${trackingFields}
    FROM conversations c JOIN channel_accounts a ON a.id=c.channel_account_id
    LEFT JOIN messages m ON m.id=(SELECT MAX(id) FROM messages x WHERE x.conversation_id=c.id)
    WHERE c.tenant_id=?1 AND c.channel=?2 ORDER BY m.id DESC`)
    .bind(tenantId,channel).all();
  return results;
}

export async function channelSyncState(db: D1Database, tenantId: string, channel: string, conversationId?: string) {
  if (conversationId && !await conversationForTenant(db,tenantId,channel,conversationId)) return null;
  const row = await db.prepare(`SELECT COALESCE(MAX(id),0) AS latest_id,
    COALESCE(MAX(CASE WHEN conversation_id=?3 THEN id ELSE 0 END),0) AS active_latest_id,
    COUNT(CASE WHEN conversation_id=?3 AND direction='in' AND media_type IS NOT NULL AND media_prepared=1 THEN 1 END) AS active_media_ready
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

export async function clearChannelConversation(db: D1Database, tenantId: string, channel: string, conversationId: string): Promise<string[] | null> {
  if (!await conversationForTenant(db,tenantId,channel,conversationId)) return null;
  const { results } = await db.prepare('SELECT media_key FROM messages WHERE tenant_id=?1 AND channel=?2 AND conversation_id=?3 AND media_key IS NOT NULL')
    .bind(tenantId,channel,conversationId).all<{media_key:string}>();
  await db.batch([
    db.prepare('UPDATE conversations SET reply_scheduled_for=NULL,last_inbound_msg_id=NULL,followup_anchor_msg_id=NULL,reply_epoch=reply_epoch+1 WHERE id=?1 AND tenant_id=?2 AND channel=?3')
      .bind(conversationId,tenantId,channel),
    db.prepare(`UPDATE followup_jobs SET status='canceled',cancel_reason='history_cleared',updated_at=?3,lease_token=NULL,lease_until=0
      WHERE tenant_id=?1 AND conversation_id=?2 AND status IN ('pending','processing') AND sending_at IS NULL`)
      .bind(tenantId,conversationId,Date.now()),
    db.prepare('DELETE FROM messages WHERE tenant_id=?1 AND channel=?2 AND conversation_id=?3').bind(tenantId,channel,conversationId),
  ]);
  return results.map(x=>x.media_key);
}

export async function channelAccountExternalId(db: D1Database, tenantId: string, accountId: number): Promise<string | null> {
  const row = await db.prepare('SELECT external_account_id FROM channel_accounts WHERE id=?1 AND tenant_id=?2')
    .bind(accountId, tenantId).first<{ external_account_id: string }>();
  return row?.external_account_id ?? null;
}

export async function saveHumanChannelOutbound(db: D1Database, conversation: ChannelConversation, text: string, externalMessageId: string): Promise<void> {
  await db.prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,contact_wa_id,direction,
    wa_message_id,external_message_id,body,status) VALUES(?1,?2,?3,?4,?5,?6,'out',?7,?7,?8,'human')`)
    .bind(conversation.tenant_id, conversation.channel, conversation.channel_account_id, conversation.id,
      conversation.external_contact_id, conversation.channel === 'whatsapp' ? conversation.external_contact_id : null,
      externalMessageId, text).run();
}

