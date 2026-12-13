// Conexão de Coexistência ativa: `w` é a conexão atual (whatsapp_accounts) e `t` o negócio.
const activeConnection = `t.active=1 AND w.connection_mode='coexistence'
  AND w.health_status<>'disconnected' AND w.access_token_enc IS NOT NULL`;
const coexistenceFrom = 'whatsapp_accounts w JOIN tenants t ON t.id=w.tenant_id';

export interface WhatsAppCoexistenceConnection {
  channel_account_id: number;
  tenant_id: string;
  generation: number;
  phone_number_id: string;
  waba_id: string;
  access_token_enc: string;
  connected_at: string;
}

export type WhatsAppSyncKind = 'history' | 'smb_app_state_sync';
export type WhatsAppImportField = 'history' | 'smb_app_state_sync' | 'smb_message_echoes';

export async function listWhatsAppSyncStatus(
  db: D1Database,
  tenantId: string,
  generation: number,
  accountId: number,
) {
  const { results } = await db
    .prepare(
      'SELECT kind,status,progress FROM whatsapp_sync WHERE tenant_id=?1 AND generation=?2 AND channel_account_id=?3 ORDER BY kind',
    )
    .bind(tenantId, generation, accountId)
    .all<{ kind: string; status: string; progress: number }>();
  return results;
}

export async function reconcileWhatsAppSyncStatuses(
  db: D1Database,
  now: number,
  stateSyncIdleCutoff: number,
  failureWindowMs: number,
) {
  await db.batch([
    db
      .prepare(`UPDATE whatsapp_sync SET status='canceled',updated_at=?1
      WHERE status IN ('pending','requesting','syncing') AND NOT EXISTS(SELECT 1 FROM ${coexistenceFrom}
        WHERE w.tenant_id=whatsapp_sync.tenant_id AND w.account_id=whatsapp_sync.channel_account_id AND w.generation=whatsapp_sync.generation
          AND ${activeConnection})`)
      .bind(now),
    db
      .prepare(`UPDATE whatsapp_sync SET status='complete',updated_at=?1
      WHERE status='syncing' AND (progress=100 OR (kind='smb_app_state_sync' AND request_id IS NOT NULL))
        AND (kind='history' OR updated_at<=?2)
        AND NOT EXISTS(SELECT 1 FROM whatsapp_import_batches b WHERE b.tenant_id=whatsapp_sync.tenant_id
          AND b.channel_account_id=whatsapp_sync.channel_account_id AND b.generation=whatsapp_sync.generation AND b.field=whatsapp_sync.kind AND b.done=0)`)
      .bind(now, stateSyncIdleCutoff),
    db
      .prepare(`UPDATE whatsapp_sync SET status='failed',updated_at=?1 WHERE
      (status='pending' AND deadline<=?1) OR (status IN ('requesting','syncing') AND deadline+?2<=?1)`)
      .bind(now, failureWindowMs),
  ]);
}

export async function listPendingWhatsAppSyncJobs(db: D1Database, now: number, tenantId?: string) {
  const { results } = await db
    .prepare(`SELECT s.tenant_id,s.channel_account_id,s.generation,s.kind,w.phone_number_id,w.waba_id,w.access_token_enc
    FROM whatsapp_sync s JOIN whatsapp_accounts w ON w.tenant_id=s.tenant_id AND w.account_id=s.channel_account_id AND w.generation=s.generation
      JOIN tenants t ON t.id=w.tenant_id
    WHERE s.status='pending' AND s.deadline>?1 AND s.updated_at<=?1 AND ${activeConnection}
      AND (?2 IS NULL OR s.tenant_id=?2)
    ORDER BY s.deadline,s.kind DESC LIMIT 12`)
    .bind(now, tenantId ?? null)
    .all<WhatsAppCoexistenceConnection & { kind: WhatsAppSyncKind }>();
  return results;
}

export async function claimWhatsAppSyncJob(
  db: D1Database,
  tenantId: string,
  generation: number,
  accountId: number,
  kind: WhatsAppSyncKind,
  now: number,
): Promise<boolean> {
  const claimed = await db
    .prepare(`UPDATE whatsapp_sync SET status='requesting',updated_at=?4
      WHERE tenant_id=?1 AND generation=?2 AND kind=?3 AND channel_account_id=?5 AND status='pending' AND deadline>?4
      AND EXISTS(SELECT 1 FROM ${coexistenceFrom} WHERE w.tenant_id=?1 AND w.generation=?2 AND w.account_id=?5 AND ${activeConnection})`)
    .bind(tenantId, generation, kind, now, accountId)
    .run();
  return Boolean(claimed.meta.changes);
}

export async function updateWhatsAppSyncJobAfterRequest(
  db: D1Database,
  tenantId: string,
  generation: number,
  accountId: number,
  kind: WhatsAppSyncKind,
  status: 'syncing' | 'pending' | 'failed',
  requestId: string | null,
  updatedAt: number,
) {
  await db
    .prepare(`UPDATE whatsapp_sync SET status=CASE WHEN status='requesting' THEN ?4 ELSE status END,
      request_id=COALESCE(?5,request_id),updated_at=?6 WHERE tenant_id=?1 AND generation=?2 AND kind=?3
       AND channel_account_id=?7 AND status NOT IN ('canceled','declined')`)
    .bind(tenantId, generation, kind, status, requestId, updatedAt, accountId)
    .run();
}

export function findActiveWhatsAppCoexistenceConnection(
  db: D1Database,
  wabaId: string,
  phoneNumberId: string,
) {
  return db
    .prepare(`SELECT w.tenant_id,w.account_id AS channel_account_id,w.generation,w.phone_number_id,w.waba_id,w.access_token_enc,w.connected_at
    FROM ${coexistenceFrom} WHERE w.phone_number_id=?1 AND w.waba_id=?2 AND ${activeConnection}`)
    .bind(phoneNumberId, wabaId)
    .first<WhatsAppCoexistenceConnection>();
}

export function acceptsWhatsAppHistorySync(
  db: D1Database,
  connection: WhatsAppCoexistenceConnection,
) {
  return db
    .prepare(`SELECT 1 AS allowed FROM whatsapp_sync WHERE tenant_id=?1 AND generation=?2
    AND channel_account_id=?3 AND kind='history' AND status IN ('requesting','syncing','complete','failed')`)
    .bind(connection.tenant_id, connection.generation, connection.channel_account_id)
    .first<number>('allowed');
}

export function updateWhatsAppSyncProgress(
  db: D1Database,
  connection: WhatsAppCoexistenceConnection,
  kind: string,
  status: string,
  progress: number,
  now = Date.now(),
) {
  return db
    .prepare(`UPDATE whatsapp_sync SET status=?4,progress=MAX(progress,?5),updated_at=?6
    WHERE tenant_id=?1 AND generation=?2 AND kind=?3 AND channel_account_id=?7 AND status IN ('requesting','syncing','failed')
      AND EXISTS(SELECT 1 FROM ${coexistenceFrom} WHERE w.tenant_id=?1 AND w.generation=?2 AND w.account_id=?7 AND ${activeConnection})`)
    .bind(
      connection.tenant_id,
      connection.generation,
      kind,
      status,
      progress,
      now,
      connection.channel_account_id,
    )
    .run();
}

export async function disconnectCoexistenceTenantFromMeta(
  db: D1Database,
  wabaId: string,
  phoneNumberId: string,
  timestampSeconds: number,
  timestampIso: string,
) {
  await db
    .prepare(`UPDATE channel_accounts SET access_token_enc=NULL,health_status='disconnected',
    health_error='meta_disconnected',health_updated_at=?4,connection_version=connection_version+1,updated_at=?4
    WHERE channel='whatsapp' AND status='connected' AND waba_id=?1 AND connection_mode='coexistence'
      AND health_status<>'disconnected' AND (?2='' OR external_account_id=?2) AND unixepoch(connected_at)<=?3`)
    .bind(wabaId, phoneNumberId, timestampSeconds, timestampIso)
    .run();
}

export async function insertArchivedWhatsAppMessage(
  db: D1Database,
  params: {
    tenantId: string;
    channelAccountId: number;
    conversationId: string;
    contact: string;
    direction: 'in' | 'out';
    externalMessageId: string;
    body: string | null;
    status: 'human' | 'answered';
    occurredAt: string;
    source: 'history' | 'business_app';
    phoneNumberId: string;
    generation: number;
    replyToId: string | null;
  },
) {
  await db
    .prepare(`INSERT OR IGNORE INTO messages(tenant_id,channel,channel_account_id,conversation_id,
    external_contact_id,direction,external_message_id,wa_message_id,body,status,created_at,wa_origin,wa_reply_to_id)
    SELECT ?1,'whatsapp',?2,?3,?4,?5,?6,?6,?7,?8,?9,?10,?13 FROM ${coexistenceFrom}
    WHERE w.tenant_id=?1 AND w.account_id=?2 AND w.phone_number_id=?11 AND w.generation=?12 AND ${activeConnection}`)
    .bind(
      params.tenantId,
      params.channelAccountId,
      params.conversationId,
      params.contact,
      params.direction,
      params.externalMessageId,
      params.body,
      params.status,
      params.occurredAt,
      params.source,
      params.phoneNumberId,
      params.generation,
      params.replyToId,
    )
    .run();
}

export async function insertWhatsAppHistoryMediaReference(
  db: D1Database,
  connection: WhatsAppCoexistenceConnection,
  messageId: string,
  mediaId: string,
  mediaType: string,
  caption: string | null,
) {
  await db
    .prepare(`INSERT OR IGNORE INTO whatsapp_history_media(tenant_id,generation,message_id,media_id,media_type,caption,channel_account_id)
    SELECT ?1,?2,?3,?4,?5,?6,?7 FROM ${coexistenceFrom}
    WHERE w.tenant_id=?1 AND w.generation=?2 AND w.account_id=?7 AND ${activeConnection}`)
    .bind(
      connection.tenant_id,
      connection.generation,
      messageId,
      mediaId,
      mediaType,
      caption,
      connection.channel_account_id,
    )
    .run();
}

export function findPendingWhatsAppHistoryMedia(
  db: D1Database,
  connection: WhatsAppCoexistenceConnection,
  messageId: string,
) {
  return db
    .prepare(`SELECT p.media_id,p.media_type,p.caption,m.id FROM whatsapp_history_media p
    JOIN messages m ON m.tenant_id=p.tenant_id AND m.channel_account_id=p.channel_account_id AND m.external_message_id=p.message_id AND m.channel='whatsapp'
    JOIN channel_accounts a ON a.id=m.channel_account_id AND a.external_account_id=?4
    WHERE p.tenant_id=?1 AND p.generation=?2 AND p.message_id=?3 AND p.channel_account_id=?5 AND m.wa_origin IN ('history','business_app') AND m.media_key IS NULL`)
    .bind(
      connection.tenant_id,
      connection.generation,
      messageId,
      connection.phone_number_id,
      connection.channel_account_id,
    )
    .first<{ media_id: string; media_type: string; caption: string | null; id: number }>();
}

export async function attachMediaToArchivedMessage(
  db: D1Database,
  params: {
    messageRowId: number;
    tenantId: string;
    key: string;
    mime: string;
    type: string;
    caption: string | null;
    generation: number;
  },
): Promise<boolean> {
  const updated = await db
    .prepare(`UPDATE messages SET media_key=?3,media_mime=?4,media_type=?5,
    body=COALESCE(?6,body) WHERE id=?1 AND tenant_id=?2 AND EXISTS(SELECT 1 FROM ${coexistenceFrom}
      WHERE w.tenant_id=?2 AND w.account_id=messages.channel_account_id AND w.generation=?7 AND ${activeConnection})`)
    .bind(
      params.messageRowId,
      params.tenantId,
      params.key,
      params.mime,
      params.type,
      params.caption,
      params.generation,
    )
    .run();
  return Boolean(updated.meta.changes);
}

export async function deleteWhatsAppHistoryMediaReference(
  db: D1Database,
  connection: WhatsAppCoexistenceConnection,
  messageId: string,
) {
  await db
    .prepare(
      'DELETE FROM whatsapp_history_media WHERE tenant_id=?1 AND generation=?2 AND message_id=?3 AND channel_account_id=?4',
    )
    .bind(connection.tenant_id, connection.generation, messageId, connection.channel_account_id)
    .run();
}

export function findWhatsAppImportBatchDone(db: D1Database, objectKey: string) {
  return db
    .prepare('SELECT done FROM whatsapp_import_batches WHERE object_key=?1')
    .bind(objectKey)
    .first<number>('done');
}

export async function insertWhatsAppImportBatch(
  db: D1Database,
  params: {
    objectKey: string;
    channelAccountId: number;
    tenantId: string;
    generation: number;
    phoneNumberId: string;
    wabaId: string;
    field: WhatsAppImportField;
    expiresAt: number;
  },
) {
  await db
    .prepare(`INSERT OR IGNORE INTO whatsapp_import_batches(object_key,tenant_id,generation,phone_number_id,waba_id,field,expires_at,channel_account_id)
      VALUES(?1,?2,?3,?4,?5,?6,?7,?8)`)
    .bind(
      params.objectKey,
      params.tenantId,
      params.generation,
      params.phoneNumberId,
      params.wabaId,
      params.field,
      params.expiresAt,
      params.channelAccountId,
    )
    .run();
}

export async function upsertWhatsAppCoexistenceContact(
  db: D1Database,
  params: {
    tenantId: string;
    phoneNumberId: string;
    contactId: string;
    phone: string | null;
    name: string | null;
    username: string | null;
    updatedAt: number;
    removed: number;
    generation: number;
    bsuid: string | null;
  },
) {
  await db
    .prepare(`INSERT INTO whatsapp_contacts(tenant_id,phone_number_id,contact_id,phone,name,username,updated_at,removed,bsuid)
    SELECT ?1,?2,COALESCE((SELECT contact_id FROM whatsapp_contacts WHERE tenant_id=?1 AND phone_number_id=?2
      AND (contact_id=?3 OR contact_id=?10 OR bsuid=?10) ORDER BY (bsuid=?10) DESC,contact_id LIMIT 1),?3),
      ?4,?5,?6,?7,?8,?10 FROM ${coexistenceFrom}
      WHERE w.tenant_id=?1 AND w.phone_number_id=?2 AND w.generation=?9 AND ${activeConnection}
    ON CONFLICT(tenant_id,phone_number_id,contact_id) DO UPDATE SET phone=COALESCE(excluded.phone,whatsapp_contacts.phone),
      name=excluded.name,username=excluded.username,updated_at=excluded.updated_at,removed=excluded.removed,
      bsuid=COALESCE(excluded.bsuid,whatsapp_contacts.bsuid)
    WHERE excluded.updated_at>whatsapp_contacts.updated_at OR
      (excluded.updated_at=whatsapp_contacts.updated_at AND excluded.removed>whatsapp_contacts.removed)`)
    .bind(
      params.tenantId,
      params.phoneNumberId,
      params.contactId,
      params.phone,
      params.name,
      params.username,
      params.updatedAt,
      params.removed,
      params.generation,
      params.bsuid,
    )
    .run();
}

export function claimWhatsAppImportBatch(
  db: D1Database,
  objectKey: string,
  leaseUntil: number,
  leaseToken: string,
  now: number,
) {
  return db
    .prepare(`UPDATE whatsapp_import_batches SET lease_until=?2,lease_token=?3
    WHERE object_key=?1 AND lease_until<=?4 AND expires_at>?4 AND done=0 RETURNING *`)
    .bind(objectKey, leaseUntil, leaseToken, now)
    .first<WhatsAppCoexistenceConnection & { position: number }>();
}

export async function isWhatsAppImportBatchBusy(
  db: D1Database,
  objectKey: string,
  now: number,
): Promise<boolean> {
  const busy = await db
    .prepare(
      'SELECT 1 AS busy FROM whatsapp_import_batches WHERE object_key=?1 AND done=0 AND expires_at>?2',
    )
    .bind(objectKey, now)
    .first();
  return Boolean(busy);
}

export async function advanceWhatsAppImportBatchPosition(
  db: D1Database,
  objectKey: string,
  leaseToken: string,
  position: number,
) {
  const result = await db
    .prepare(
      'UPDATE whatsapp_import_batches SET position=?3 WHERE object_key=?1 AND lease_token=?2',
    )
    .bind(objectKey, leaseToken, position)
    .run();
  return result.meta.changes === 1;
}

export async function completeWhatsAppImportBatch(
  db: D1Database,
  objectKey: string,
  leaseToken: string,
) {
  const result = await db
    .prepare('UPDATE whatsapp_import_batches SET done=1 WHERE object_key=?1 AND lease_token=?2')
    .bind(objectKey, leaseToken)
    .run();
  return result.meta.changes === 1;
}

export async function releaseWhatsAppImportBatchLease(
  db: D1Database,
  objectKey: string,
  leaseToken: string,
) {
  await db
    .prepare(
      'UPDATE whatsapp_import_batches SET lease_until=0,lease_token=NULL WHERE object_key=?1 AND lease_token=?2',
    )
    .bind(objectKey, leaseToken)
    .run();
}

export async function markWhatsAppSyncFailedForBatch(
  db: D1Database,
  objectKey: string,
  now: number,
) {
  await db
    .prepare(`UPDATE whatsapp_sync SET status='failed',updated_at=?2
    WHERE status IN ('requesting','syncing') AND EXISTS(SELECT 1 FROM whatsapp_import_batches b
      WHERE b.object_key=?1 AND b.done=0 AND b.tenant_id=whatsapp_sync.tenant_id
        AND b.channel_account_id=whatsapp_sync.channel_account_id AND b.generation=whatsapp_sync.generation AND b.field=whatsapp_sync.kind)`)
    .bind(objectKey, now)
    .run();
}

export async function purgeExpiredWhatsAppSignupState(
  db: D1Database,
  now: number,
  pinWindowCutoff: number,
) {
  await db.batch([
    db
      .prepare('DELETE FROM whatsapp_signup_attempts WHERE expires_at<=?1 AND lease_until<=?1')
      .bind(now),
    db.prepare('DELETE FROM whatsapp_pin_limits WHERE window_start<=?1').bind(pinWindowCutoff),
    db.prepare(`DELETE FROM whatsapp_history_media WHERE NOT EXISTS(SELECT 1 FROM ${coexistenceFrom}
      WHERE w.tenant_id=whatsapp_history_media.tenant_id AND w.account_id=whatsapp_history_media.channel_account_id AND w.generation=whatsapp_history_media.generation
        AND ${activeConnection})`),
  ]);
}

export async function listExpiredWhatsAppImportBatchKeys(db: D1Database, now: number) {
  const { results } = await db
    .prepare('SELECT object_key FROM whatsapp_import_batches WHERE expires_at<=?1 LIMIT 200')
    .bind(now)
    .all<{ object_key: string }>();
  return results;
}

export async function deleteWhatsAppImportBatchesByKeys(db: D1Database, objectKeys: string[]) {
  await db.batch(
    objectKeys.map((objectKey) =>
      db.prepare('DELETE FROM whatsapp_import_batches WHERE object_key=?1').bind(objectKey),
    ),
  );
}

export async function searchActiveWhatsAppContacts(
  db: D1Database,
  tenantId: string,
  nameOrUsername: string,
  digits: string,
) {
  const { results } = await db
    .prepare(`SELECT c.contact_id,c.phone,c.name,c.username
    FROM whatsapp_contacts c
      JOIN whatsapp_accounts w ON w.tenant_id=c.tenant_id AND w.phone_number_id=c.phone_number_id
      JOIN tenants t ON t.id=w.tenant_id
    WHERE c.tenant_id=?1 AND c.removed=0 AND ${activeConnection}
      AND (instr(lower(c.name),lower(?2))>0 OR instr(lower(c.username),lower(?2))>0
        OR (?3<>'' AND instr(c.phone,?3)>0))
    ORDER BY c.name,c.phone,c.contact_id LIMIT 30`)
    .bind(tenantId, nameOrUsername, digits)
    .all<{
      contact_id: string;
      phone: string | null;
      name: string | null;
      username: string | null;
    }>();
  return results;
}

export async function findConnectedWhatsAppPhoneNumberId(
  db: D1Database,
  tenantId: string,
  channelAccountId?: number,
) {
  const { results } = await db
    .prepare(`SELECT w.account_id, w.phone_number_id FROM ${coexistenceFrom}
    WHERE w.tenant_id=?1 AND t.active=1 AND w.health_status<>'disconnected'
      AND (?2 IS NULL OR w.account_id=?2)`)
    .bind(tenantId, channelAccountId ?? null)
    .all<{ account_id: number; phone_number_id: string }>();
  if (results.length > 1) return { status: 'ambiguous' as const };
  if (!results[0]) return { status: 'not_found' as const };
  return { status: 'ok' as const, phoneNumberId: results[0].phone_number_id };
}

export async function findActiveWhatsAppContactById(
  db: D1Database,
  tenantId: string,
  contactId: string,
  channelAccountId?: number,
) {
  const { results } = await db
    .prepare(`SELECT c.contact_id,c.name,c.username,c.phone_number_id,c.phone,c.bsuid FROM whatsapp_contacts c
    JOIN whatsapp_accounts w ON w.tenant_id=c.tenant_id AND w.phone_number_id=c.phone_number_id
    JOIN tenants t ON t.id=w.tenant_id
    WHERE c.tenant_id=?1 AND c.contact_id=?2 AND c.removed=0 AND ${activeConnection}
      AND (?3 IS NULL OR w.account_id=?3)`)
    .bind(tenantId, contactId, channelAccountId ?? null)
    .all<{
      contact_id: string;
      name: string | null;
      phone_number_id: string;
      phone: string | null;
      bsuid: string | null;
      username: string | null;
    }>();
  if (results.length > 1) return { status: 'ambiguous' as const };
  if (!results[0]) return { status: 'not_found' as const };
  return { status: 'ok' as const, contact: results[0] };
}
