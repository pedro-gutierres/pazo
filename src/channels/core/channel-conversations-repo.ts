import { ensureContact, updateContactNameStatement } from '../../contacts';
import type { InstagramInboundJob } from '../../shared/types';
import { whatsappBsuid, whatsappContactPhone } from '../whatsapp/whatsapp-address';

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
  contact_id: string | null;
  wa_contact_phone: string | null;
  wa_contact_bsuid: string | null;
  contact_name: string | null;
  contact_username: string | null;
  ai_paused: number;
  returning_customer: number;
  last_inbound_msg_id: number | null;
  reply_scheduled_for: number | null;
  handoff_reason: string | null;
  handoff_at: string | null;
  ai_resume_at: string | null;
  ai_auto_resumed_at: string | null;
  reply_epoch: number;
  tracking_text_seen: number;
  attribution_source: string | null;
}

const conversationFields = `c.id,c.tenant_id,c.channel,c.channel_account_id,c.external_contact_id,c.contact_id,
  ct.phone AS wa_contact_phone,ct.whatsapp_bsuid AS wa_contact_bsuid,ct.name AS contact_name,c.contact_username,
  c.ai_paused,c.returning_customer,c.last_inbound_msg_id,c.reply_scheduled_for,c.handoff_reason,
  c.handoff_at,c.ai_resume_at,c.ai_auto_resumed_at,c.reply_epoch,c.tracking_text_seen,c.attribution_source`;

export async function ensureChannelAccount(
  db: D1Database,
  tenantId: string,
  channel: string,
  externalAccountId: string,
): Promise<number> {
  if (!channel || !externalAccountId) throw new Error('Conta de canal inválida.');
  // A conta do WhatsApp nasce no cadastro do número; aqui ela só é reaproveitada.
  if (channel !== 'whatsapp')
    await db
      .prepare(`INSERT OR IGNORE INTO channel_accounts(tenant_id,channel,external_account_id,status)
      VALUES(?1,?2,?3,'disconnected')`)
      .bind(tenantId, channel, externalAccountId)
      .run();
  const row = await db
    .prepare(
      'SELECT id FROM channel_accounts WHERE tenant_id=?1 AND channel=?2 AND external_account_id=?3',
    )
    .bind(tenantId, channel, externalAccountId)
    .first<{ id: number }>();
  if (!row) throw new Error('Conta de canal indisponível.');
  return row.id;
}

export async function ensureConversation(
  db: D1Database,
  tenantId: string,
  channel: string,
  externalAccountId: string,
  contactId: string,
  contactName?: string,
): Promise<ChannelConversation> {
  if (!contactId?.trim()) throw new Error('Contato inválido.');
  const [accountId, contactRecord] = await Promise.all([
    ensureChannelAccount(db, tenantId, channel, externalAccountId),
    ensureContact(db, tenantId, {
      phone: channel === 'whatsapp' ? whatsappContactPhone(contactId) : null,
      whatsappBsuid: channel === 'whatsapp' ? whatsappBsuid(contactId) : null,
      instagramId: channel === 'instagram' ? contactId : null,
      name: contactName ?? null,
    }),
  ]);
  await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id,tracking_inbound_seen,tracking_text_seen)
      VALUES(?1,?2,?3,?4,?5,?6,0,0)`)
      .bind(crypto.randomUUID(), tenantId, channel, accountId, contactId, contactRecord.id),
    db
      .prepare(`UPDATE conversations SET contact_id=COALESCE(contact_id,?5)
      WHERE tenant_id=?1 AND channel=?2 AND channel_account_id=?3 AND external_contact_id=?4 AND contact_id IS NULL`)
      .bind(tenantId, channel, accountId, contactId, contactRecord.id),
  ]);
  const row = await db
    .prepare(`SELECT ${conversationFields}
    FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
    WHERE c.tenant_id=?1 AND c.channel=?2 AND c.channel_account_id=?3 AND c.external_contact_id=?4`)
    .bind(tenantId, channel, accountId, contactId)
    .first<ChannelConversation>();
  if (!row) throw new Error('Conversa indisponível.');
  return row;
}

export async function ensureWhatsAppConversation(
  db: D1Database,
  tenantId: string,
  phoneNumberId: string,
  contact: {
    address: string;
    bsuid?: string | null;
    name?: string | null;
    username?: string | null;
  },
) {
  const phone = whatsappContactPhone(contact.address);
  const bsuid = whatsappBsuid(contact.bsuid) ?? whatsappBsuid(contact.address);
  if (!phone && !bsuid)
    return ensureConversation(
      db,
      tenantId,
      'whatsapp',
      phoneNumberId,
      contact.address,
      contact.name ?? undefined,
    );

  const [accountId, contactRecord] = await Promise.all([
    ensureChannelAccount(db, tenantId, 'whatsapp', phoneNumberId),
    ensureContact(db, tenantId, {
      phone,
      whatsappBsuid: bsuid,
      name: contact.name ?? null,
    }),
  ]);
  const args = [tenantId, accountId, contactRecord.id, phone, bsuid] as const;
  // Match provider-supplied aliases within this business number. Keep existing conversation IDs and history.
  const match = `SELECT c.id FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
    WHERE c.tenant_id=?1 AND c.channel='whatsapp' AND c.channel_account_id=?2
    AND (c.contact_id=?3 OR c.external_contact_id=?5 OR ct.whatsapp_bsuid=?5
      OR ((c.external_contact_id=?4 OR ct.phone=?4)
        AND (?5 IS NULL OR ct.whatsapp_bsuid IS NULL OR ct.whatsapp_bsuid=?5)))
    ORDER BY CASE WHEN ct.phone IS NOT NULL AND ct.whatsapp_bsuid IS NOT NULL THEN 0
      WHEN c.external_contact_id=?4 THEN 1 ELSE 2 END, c.id LIMIT 1`;
  const [, , selected] = await db.batch<ChannelConversation>([
    db
      .prepare(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id,tracking_inbound_seen,tracking_text_seen)
      SELECT ?6,?1,'whatsapp',?2,CASE WHEN ?5 IS NOT NULL AND EXISTS(SELECT 1 FROM conversations
        WHERE tenant_id=?1 AND channel='whatsapp' AND channel_account_id=?2 AND external_contact_id=?4)
        THEN ?5 ELSE COALESCE(?4,?5) END,?3,0,0 WHERE NOT EXISTS (${match})`)
      .bind(...args, crypto.randomUUID()),
    db
      .prepare(`UPDATE conversations SET contact_id=COALESCE(contact_id,?3),
      contact_username=COALESCE(?6,contact_username) WHERE id=(${match})`)
      .bind(...args, contact.username ?? null),
    db
      .prepare(
        `SELECT ${conversationFields} FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id WHERE c.id=(${match})`,
      )
      .bind(...args),
  ]);
  const row = selected?.results[0];
  if (!row) throw new Error('Conversa indisponível.');
  return row;
}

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

// Conversa só aparece no painel com a conta conectada; desconectar não apaga, reconectar traz de volta.
export const conversationOnConnectedAccountSql = (alias: string) =>
  `EXISTS (SELECT 1 FROM channel_accounts visible_account WHERE visible_account.id=${alias}.channel_account_id
    AND visible_account.tenant_id=${alias}.tenant_id AND visible_account.status='connected')`;

/** Conversa do negócio; com `onlyConnected`, só se a conta dela estiver conectada (o painel). */
export async function conversationForTenant(
  db: D1Database,
  tenantId: string,
  channel: string,
  conversationId: string,
  onlyConnected = false,
): Promise<ChannelConversation | null> {
  return db
    .prepare(`SELECT ${conversationFields}
    FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
    WHERE c.id=?1 AND c.tenant_id=?2 AND c.channel=?3
      AND (?4=0 OR ${conversationOnConnectedAccountSql('c')})`)
    .bind(conversationId, tenantId, channel, onlyConnected ? 1 : 0)
    .first<ChannelConversation>();
}

export const visibleConversationForTenant = (
  db: D1Database,
  tenantId: string,
  channel: string,
  conversationId: string,
) => conversationForTenant(db, tenantId, channel, conversationId, true);

// Gatilhos na gravação da mensagem recebida: `crm_record_inbound` atualiza entrada no Funil e
// cancela follow-ups pendentes; `crm_reopen_lost_on_inbound` reabre lead perdido em novo ciclo.
export async function claimChannelInbound(
  db: D1Database,
  conversation: ChannelConversation,
  externalMessageId: string,
  body: string | null,
  contactName?: string,
): Promise<'new' | 'retry' | 'done'> {
  if (!externalMessageId) throw new Error('Identificador de mensagem obrigatório.');
  if (contactName && conversation.contact_id)
    await updateContactNameStatement(
      db,
      conversation.tenant_id,
      conversation.contact_id,
      contactName,
      false,
    ).run();
  const r = await db
    .prepare(`INSERT OR IGNORE INTO messages
    (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,contact_name,direction,external_message_id,wa_message_id,body)
    VALUES(?1,?2,?3,?4,?5,?6,'in',?7,?8,?9)`)
    .bind(
      conversation.tenant_id,
      conversation.channel,
      conversation.channel_account_id,
      conversation.id,
      conversation.external_contact_id,
      contactName ?? null,
      externalMessageId,
      conversation.channel === 'whatsapp' ? externalMessageId : null,
      body,
    )
    .run();
  if ((r.meta?.changes ?? 0) === 1) return 'new';
  const row = await db
    .prepare('SELECT status FROM messages WHERE channel_account_id=?1 AND external_message_id=?2')
    .bind(conversation.channel_account_id, externalMessageId)
    .first<{ status: string }>();
  return row?.status === 'answered' ? 'done' : 'retry';
}

export async function channelMessages(
  db: D1Database,
  tenantId: string,
  channel: string,
  conversationId: string,
  beforeId?: number,
) {
  const conversation = await visibleConversationForTenant(db, tenantId, channel, conversationId);
  if (!conversation) return null;
  const {
    tracking_text_seen: _,
    attribution_source: _source,
    wa_contact_phone: _phone,
    wa_contact_bsuid: _bsuid,
    ...publicConversation
  } = conversation;
  if (channel === 'whatsapp') {
    const [page, latest] = await Promise.all([
      db
        .prepare(`SELECT id,tenant_id,channel,conversation_id,external_contact_id,contact_name,direction,body,status,
        media_key,media_mime,media_type,created_at,wa_origin FROM messages m
        WHERE m.tenant_id=?1 AND m.channel='whatsapp' AND m.conversation_id=?2 AND (?3 IS NULL OR
          (julianday(m.created_at),m.id)<(SELECT julianday(created_at),id FROM messages
            WHERE id=?3 AND tenant_id=?1 AND conversation_id=?2))
        ORDER BY julianday(m.created_at) DESC,m.id DESC LIMIT 101`)
        .bind(tenantId, conversationId, beforeId ?? null)
        .all<{ id: number }>(),
      db
        .prepare(
          'SELECT MAX(id) AS latest_id FROM messages WHERE tenant_id=?1 AND conversation_id=?2',
        )
        .bind(tenantId, conversationId)
        .first<number>('latest_id'),
    ]);
    const messages = page.results.slice(0, 100).reverse();
    return {
      conversation: publicConversation,
      messages,
      latest_id: latest ?? 0,
      before: page.results.length > 100 ? (messages[0]?.id ?? null) : null,
    };
  }
  const { results } = await db
    .prepare(`SELECT id,tenant_id,channel,conversation_id,external_contact_id,contact_name,direction,body,status,media_key,media_mime,media_type,created_at
    FROM messages WHERE tenant_id=?1 AND channel=?2 AND conversation_id=?3 ORDER BY id DESC LIMIT 100`)
    .bind(tenantId, channel, conversationId)
    .all<{ id: number }>();
  const { results: files } = await db
    .prepare(`SELECT a.message_id,a.position,a.media_mime,a.media_type
    FROM message_attachments a JOIN messages m ON m.id=a.message_id
    WHERE m.tenant_id=?1 AND m.channel='instagram' AND m.conversation_id=?2
      AND m.id>=(SELECT COALESCE(MIN(id),0) FROM (SELECT id FROM messages
        WHERE tenant_id=?1 AND channel='instagram' AND conversation_id=?2 ORDER BY id DESC LIMIT 100))
    ORDER BY a.position`)
    .bind(tenantId, conversationId)
    .all<{ message_id: number; position: number; media_mime: string; media_type: string }>();
  const attachments = new Map<number, typeof files>();
  for (const file of files) {
    const current = attachments.get(file.message_id) || [];
    current.push(file);
    attachments.set(file.message_id, current);
  }
  return {
    conversation: publicConversation,
    messages: results.reverse().map((message) => ({
      ...message,
      attachments: attachments.get(message.id) || [],
    })),
  };
}

function inboxSearchPattern(query: string | undefined) {
  if (!query) return null;
  // SQLite's built-in lower() only folds ASCII. Match both cases for accented names too.
  const literal = Array.from(query, (character) => {
    if ('[*?'.includes(character)) return `[${character}]`;
    const upper = character.toUpperCase();
    const lower = character.toLowerCase();
    return upper !== lower && Array.from(upper).length === 1 && Array.from(lower).length === 1
      ? `[${upper}${lower}]`
      : character;
  }).join('');
  return `*${literal}*`;
}

export async function listChannelConversations(
  db: D1Database,
  tenantId: string,
  channel: string,
  tracking = false,
  options: { cursor?: [number, number, string]; query?: string; id?: string } = {},
) {
  const trackingFields = tracking
    ? ',c.attribution_source,c.attribution_campaign,c.attributed_at,c.ctwa_clid IS NOT NULL AS has_ctwa_clid'
    : '';
  const { results } = await db
    .prepare(`WITH inbox AS (SELECT c.id,c.channel,c.channel_account_id,a.external_account_id,c.external_contact_id,COALESCE(wc.name,ct.name) AS contact_name,COALESCE(wc.username,c.contact_username) AS contact_username,c.ai_paused,c.reply_scheduled_for,c.returning_customer,c.handoff_reason,c.handoff_at,c.ai_resume_at,c.ai_auto_resumed_at,
    CASE WHEN c.channel='instagram' THEN a.status='connected' AND a.access_token_enc IS NOT NULL
      ELSE a.status='connected' AND a.health_status<>'disconnected'
        AND (a.connection_mode IS NULL OR ct.phone IS NOT NULL OR ct.whatsapp_bsuid IS NOT NULL
          OR c.external_contact_id NOT GLOB '*[^0-9]*' OR c.external_contact_id GLOB '[A-Z][A-Z].?*') END AS can_send,
    COALESCE(julianday(m.created_at),0) AS sort_time, COALESCE(m.id,0) AS sort_id,
    m.id AS latest_message_id,m.body AS last_body,m.direction AS last_direction,m.created_at AS last_created_at,
    (SELECT count(*) FROM messages x WHERE x.conversation_id=c.id) AS message_count${trackingFields}
    FROM conversations c JOIN channel_accounts a ON a.id=c.channel_account_id JOIN tenants t ON t.id=c.tenant_id
    LEFT JOIN contacts ct ON ct.id=c.contact_id
    LEFT JOIN whatsapp_contacts wc ON c.channel='whatsapp' AND wc.tenant_id=c.tenant_id
      AND wc.phone_number_id=a.external_account_id AND wc.contact_id=(SELECT contact_id FROM whatsapp_contacts
        WHERE tenant_id=c.tenant_id AND phone_number_id=a.external_account_id AND removed=0
          AND (contact_id IN (c.external_contact_id,ct.phone,ct.whatsapp_bsuid) OR bsuid=ct.whatsapp_bsuid)
        ORDER BY (contact_id=c.external_contact_id) DESC,updated_at DESC,contact_id LIMIT 1)
    LEFT JOIN messages m ON m.id=(SELECT id FROM messages x WHERE x.conversation_id=c.id
      ORDER BY julianday(x.created_at) DESC,x.id DESC LIMIT 1)
    WHERE c.tenant_id=?1 AND c.channel=?2 AND a.status='connected' AND (?3 IS NULL OR c.id=?3))
    SELECT * FROM inbox WHERE (channel<>'instagram' OR message_count>0) AND (?4 IS NULL OR (sort_time,sort_id,id)<(?4,?5,?6))
      AND (?7 IS NULL OR contact_name GLOB ?7 OR ('@'||coalesce(contact_username,'')) GLOB ?7
        OR external_contact_id GLOB ?7 OR last_body GLOB ?7)
    ORDER BY sort_time DESC,sort_id DESC,id DESC LIMIT 51`)
    .bind(
      tenantId,
      channel,
      options.id ?? null,
      ...(options.cursor ?? [null, null, null]),
      inboxSearchPattern(options.query),
    )
    .all<{ id: string; sort_time: number; sort_id: number }>();
  return results;
}

export async function channelSyncState(
  db: D1Database,
  tenantId: string,
  channel: string,
  conversationId?: string,
) {
  if (
    conversationId &&
    !(await visibleConversationForTenant(db, tenantId, channel, conversationId))
  )
    return null;
  const row = await db
    .prepare(`SELECT COALESCE(MAX(id),0) AS latest_id,
    COALESCE(MAX(CASE WHEN conversation_id=?3 THEN id ELSE 0 END),0) AS active_latest_id,
    COUNT(CASE WHEN conversation_id=?3 AND (direction='in' OR wa_origin='business_app' OR wa_origin='history') AND media_type IS NOT NULL AND media_prepared=1 THEN 1 END) AS active_media_ready
    FROM messages WHERE tenant_id=?1 AND channel=?2`)
    .bind(tenantId, channel, conversationId ?? '')
    .first<{ latest_id: number; active_latest_id: number; active_media_ready: number }>();
  return row ?? { latest_id: 0, active_latest_id: 0, active_media_ready: 0 };
}

export async function channelReplyStates(db: D1Database, tenantId: string, channel: string) {
  const { results } = await db
    .prepare(`SELECT id,ai_paused,reply_scheduled_for,handoff_reason FROM conversations
      WHERE tenant_id=?1 AND channel=?2 AND (ai_paused=1 OR reply_scheduled_for IS NOT NULL)`)
    .bind(tenantId, channel)
    .all<{
      id: string;
      ai_paused: number;
      reply_scheduled_for: number | null;
      handoff_reason: string | null;
    }>();
  return results;
}

export async function setChannelAiPaused(
  db: D1Database,
  tenantId: string,
  channel: string,
  conversationId: string,
  paused: boolean,
): Promise<boolean> {
  const statements = [
    db
      .prepare(`UPDATE conversations SET ai_paused=?1,
      reply_scheduled_for=CASE WHEN ?1=1 OR ai_paused=1 THEN NULL ELSE reply_scheduled_for END,
      reply_epoch=reply_epoch+CASE WHEN ?1=1 OR ai_paused=1 THEN 1 ELSE 0 END,
      handoff_reason=CASE WHEN ?1=0 THEN NULL ELSE handoff_reason END,
      handoff_at=CASE WHEN ?1=0 THEN NULL ELSE handoff_at END,ai_resume_at=NULL,ai_auto_resumed_at=NULL,
      updated_at=datetime('now')
      WHERE id=?2 AND tenant_id=?3 AND channel=?4`)
      .bind(paused ? 1 : 0, conversationId, tenantId, channel),
  ];
  if (paused) {
    statements.push(
      db
        .prepare(`UPDATE messages SET status='answered'
      WHERE conversation_id=?1 AND tenant_id=?2 AND channel=?3 AND direction='in' AND status='received'`)
        .bind(conversationId, tenantId, channel),
    );
  }
  const [result] = await db.batch(statements);
  return result?.meta.changes === 1;
}

export async function setReturningCustomer(
  db: D1Database,
  tenantId: string,
  channel: string,
  conversationId: string,
  returning: boolean,
) {
  const result = await db
    .prepare(`UPDATE conversations SET returning_customer=?1
    WHERE id=?2 AND tenant_id=?3 AND channel=?4`)
    .bind(Number(returning), conversationId, tenantId, channel)
    .run();
  return result.meta.changes === 1;
}

export async function channelAccountExternalId(
  db: D1Database,
  tenantId: string,
  accountId: number,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT external_account_id FROM channel_accounts WHERE id=?1 AND tenant_id=?2')
    .bind(accountId, tenantId)
    .first<{ external_account_id: string }>();
  return row?.external_account_id ?? null;
}

export async function saveHumanChannelOutbound(
  db: D1Database,
  conversation: ChannelConversation,
  text: string | null,
  externalMessageId: string,
  media?: StoredMedia,
): Promise<void> {
  await db
    .prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,direction,
    wa_message_id,external_message_id,body,status,media_key,media_mime,media_type,media_prepared)
    VALUES(?1,?2,?3,?4,?5,'out',?6,?7,?8,'human',?9,?10,?11,1)`)
    .bind(
      conversation.tenant_id,
      conversation.channel,
      conversation.channel_account_id,
      conversation.id,
      conversation.external_contact_id,
      conversation.channel === 'whatsapp' ? externalMessageId : null,
      externalMessageId,
      text,
      media?.key ?? null,
      media?.mime ?? null,
      media?.type ?? null,
    )
    .run();
}

/** Conversa de qualquer canal, com a hora da última mensagem do cliente em epoch ms. */
export async function businessNoticeConversation(
  db: D1Database,
  tenantId: string,
  conversationId: string,
): Promise<(ChannelConversation & { last_inbound_ms: number | null }) | null> {
  return db
    .prepare(`SELECT ${conversationFields},
      CASE WHEN c.last_inbound_at IS NULL THEN NULL
        ELSE CAST(round((julianday(c.last_inbound_at)-2440587.5)*86400000) AS INTEGER) END AS last_inbound_ms
    FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
    WHERE c.id=?1 AND c.tenant_id=?2`)
    .bind(conversationId, tenantId)
    .first<ChannelConversation & { last_inbound_ms: number | null }>();
}

/** Aviso do negócio enviado: fica no histórico como mensagem do atendimento, sem pausar a IA. */
export async function saveBusinessNoticeOutbound(
  db: D1Database,
  conversation: ChannelConversation,
  text: string,
  externalMessageId: string,
): Promise<void> {
  await db
    .prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,direction,
    wa_message_id,external_message_id,body,status)
    VALUES(?1,?2,?3,?4,?5,'out',?6,?7,?8,'sent')`)
    .bind(
      conversation.tenant_id,
      conversation.channel,
      conversation.channel_account_id,
      conversation.id,
      conversation.external_contact_id,
      conversation.channel === 'whatsapp' ? externalMessageId : null,
      externalMessageId,
      text,
    )
    .run();
}
