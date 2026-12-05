import { isConfiguredPhoneNumberId } from '../../account/business-repo';
import { decryptEncryptedTenantTokenForEnv } from '../../account/auth';
import { mimeToExtension } from '../../shared/media';
import { readBounded } from '../../shared/http';
import type { Env, Tenant } from '../../shared/types';
import { ensureWhatsAppConversation } from '../core/channel-conversations-repo';
import { whatsappBsuid, whatsappContactPhone } from './whatsapp-address';
import { fetchWhatsAppMedia, whatsappGraphPost } from './whatsapp';
import { logWarn } from '../../shared/log';

const hour = 3600_000;
const idPattern = /^\d{1,32}$/;
const importPrefix = 'whatsapp-sync/';
const activeConnection = `t.active=1 AND t.wa_connection_mode='coexistence'
  AND t.wa_health_status<>'disconnected' AND t.access_token_enc IS NOT NULL`;

interface Connection {
  tenant_id: string;
  generation: number;
  phone_number_id: string;
  waba_id: string;
  access_token_enc: string;
  wa_connected_at: string;
}

type RecordValue = Record<string, unknown>;
function object(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : {};
}
function records(value: unknown) {
  return Array.isArray(value) ? value.map(object) : [];
}
function text(value: unknown, limit = 4096): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}
function providerTime(value: unknown) {
  const number = typeof value === 'number' || typeof value === 'string' ? Number(value) * 1000 : 0;
  return Number.isSafeInteger(number) && number > 0 && number <= Date.now() + 60_000 ? number : 0;
}
function phone(value: unknown) {
  const normalized = text(value, 36).replace(/^\+/, '');
  return idPattern.test(normalized) ? normalized : '';
}
function address(value: unknown, scopedId: unknown) {
  return whatsappContactPhone(value) ?? whatsappBsuid(scopedId) ?? whatsappBsuid(value) ?? '';
}

export async function whatsappSyncStatus(db: D1Database, tenant: Tenant) {
  const { results } = await db
    .prepare(
      'SELECT kind,status,progress FROM whatsapp_sync WHERE tenant_id=?1 AND generation=?2 ORDER BY kind',
    )
    .bind(tenant.id, tenant.wa_connection_generation ?? 0)
    .all<{ kind: string; status: string; progress: number }>();
  return results;
}

export async function processWhatsAppSyncRequests(env: Env, tenantId?: string) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE whatsapp_sync SET status='canceled',updated_at=?1
      WHERE status IN ('pending','requesting','syncing') AND NOT EXISTS(SELECT 1 FROM tenants t
        WHERE t.id=tenant_id AND t.wa_connection_generation=generation AND ${activeConnection})`).bind(
      now,
    ),
    env.DB.prepare(`UPDATE whatsapp_sync SET status='complete',updated_at=?1
      WHERE status='syncing' AND (progress=100 OR (kind='smb_app_state_sync' AND request_id IS NOT NULL))
        AND (kind='history' OR updated_at<=?2)
        AND NOT EXISTS(SELECT 1 FROM whatsapp_import_batches b WHERE b.tenant_id=whatsapp_sync.tenant_id
          AND b.generation=whatsapp_sync.generation AND b.field=whatsapp_sync.kind AND b.done=0)`).bind(
      now,
      now - 300_000,
    ),
    env.DB.prepare(`UPDATE whatsapp_sync SET status='failed',updated_at=?1 WHERE
      (status='pending' AND deadline<=?1) OR (status IN ('requesting','syncing') AND deadline+?2<=?1)`).bind(
      now,
      24 * hour,
    ),
  ]);
  const { results } =
    await env.DB.prepare(`SELECT s.tenant_id,s.generation,s.kind,t.phone_number_id,t.waba_id,t.access_token_enc
    FROM whatsapp_sync s JOIN tenants t ON t.id=s.tenant_id AND t.wa_connection_generation=s.generation
    WHERE s.status='pending' AND s.deadline>?1 AND s.updated_at<=?1 AND ${activeConnection}
      AND (?2 IS NULL OR s.tenant_id=?2)
    ORDER BY s.deadline,s.kind DESC LIMIT 12`)
      .bind(now, tenantId ?? null)
      .all<Connection & { kind: 'history' | 'smb_app_state_sync' }>();
  for (const job of results) {
    const key = [job.tenant_id, job.generation, job.kind] as const;
    const claimed = await env.DB.prepare(`UPDATE whatsapp_sync SET status='requesting',updated_at=?4
      WHERE tenant_id=?1 AND generation=?2 AND kind=?3 AND status='pending' AND deadline>?4
      AND EXISTS(SELECT 1 FROM tenants t WHERE t.id=?1 AND t.wa_connection_generation=?2 AND ${activeConnection})`)
      .bind(...key, Date.now())
      .run();
    if (!claimed.meta.changes) continue;
    const token = await decryptEncryptedTenantTokenForEnv(job.access_token_enc, env);
    let result: Awaited<ReturnType<typeof whatsappGraphPost>> | null = null;
    if (token) {
      try {
        result = await whatsappGraphPost(
          { ...env, GRAPH_VERSION: 'v27.0' },
          token,
          job.phone_number_id,
          'smb_app_data',
          {
            messaging_product: 'whatsapp',
            sync_type: job.kind,
          },
        );
      } catch (error) {
        // An ambiguous provider response can still produce webhooks. Avoid requesting the one-time import again.
        logWarn('WA_SYNC_REQUEST_UNCERTAIN', {
          tenant_id: job.tenant_id,
          channel: 'whatsapp',
          error,
          details: { kind: job.kind },
        });
        continue;
      }
    }
    const requestId = result?.ok ? text(result.data?.request_id, 200) : '';
    const status = requestId ? 'syncing' : result?.status === 429 ? 'pending' : 'failed';
    await env.DB.prepare(`UPDATE whatsapp_sync SET status=CASE WHEN status='requesting' THEN ?4 ELSE status END,
      request_id=COALESCE(?5,request_id),updated_at=?6 WHERE tenant_id=?1 AND generation=?2 AND kind=?3
       AND status NOT IN ('canceled','declined')`)
      .bind(...key, status, requestId || null, Date.now() + (status === 'pending' ? 60_000 : 0))
      .run();
  }
}

function currentConnection(env: Env, waba: string, phoneNumber: string) {
  return env.DB.prepare(`SELECT t.id AS tenant_id,t.wa_connection_generation AS generation,
    t.phone_number_id,t.waba_id,t.access_token_enc,t.wa_connected_at FROM tenants t
    WHERE t.phone_number_id=?1 AND t.waba_id=?2 AND ${activeConnection}`)
    .bind(phoneNumber, waba)
    .first<Connection>();
}

function acceptsWhatsAppHistory(db: D1Database, connection: Connection) {
  return db
    .prepare(`SELECT 1 AS allowed FROM whatsapp_sync WHERE tenant_id=?1 AND generation=?2
    AND kind='history' AND status IN ('requesting','syncing','complete','failed')`)
    .bind(connection.tenant_id, connection.generation)
    .first<number>('allowed');
}

function setSyncStatus(
  db: D1Database,
  connection: Connection,
  kind: string,
  status: string,
  progress: number,
) {
  return db
    .prepare(`UPDATE whatsapp_sync SET status=?4,progress=MAX(progress,?5),updated_at=?6
    WHERE tenant_id=?1 AND generation=?2 AND kind=?3 AND status IN ('requesting','syncing','failed')
      AND EXISTS(SELECT 1 FROM tenants t WHERE t.id=?1 AND t.wa_connection_generation=?2 AND ${activeConnection})`)
    .bind(connection.tenant_id, connection.generation, kind, status, progress, Date.now())
    .run();
}

async function disconnectFromMeta(env: Env, entry: RecordValue, value: RecordValue) {
  if (value.event !== 'PARTNER_REMOVED' && value.event !== 'ACCOUNT_OFFBOARDED') return;
  const waba =
    phone(object(value.waba_info).waba_id) ||
    (value.event === 'ACCOUNT_OFFBOARDED' ? phone(entry.id) : '');
  const timestamp = providerTime(entry.time);
  if (!waba || !timestamp) return;
  const phoneId = phone(object(value.metadata).phone_number_id) || phone(value.phone_number_id);
  await env.DB.prepare(`UPDATE tenants SET access_token_enc=NULL,wa_health_status='disconnected',
    wa_health_error='meta_disconnected',wa_health_updated_at=?4,wa_connection_generation=wa_connection_generation+1
    WHERE waba_id=?1 AND wa_connection_mode='coexistence' AND wa_health_status<>'disconnected'
      AND (?2='' OR phone_number_id=?2) AND unixepoch(wa_connected_at)<=?3`)
    .bind(waba, phoneId, Math.floor(timestamp / 1000), new Date(timestamp).toISOString())
    .run();
}

interface ArchivedMessage {
  id: string;
  contact: string;
  bsuid: string | null;
  direction: 'in' | 'out';
  timestamp: number;
  type: string;
  body: string | null;
  mediaId: string;
  replyTo: string | null;
}

function archivedMessage(
  message: RecordValue,
  contact: string,
  bsuid: string | null,
  direction: 'in' | 'out',
): ArchivedMessage | null {
  const id = text(message.id, 256);
  const timestamp = providerTime(message.timestamp);
  if (!id || !contact || !timestamp) return null;
  const type = text(message.type, 40);
  const content = object(message[type]);
  const body =
    text(content.body) ||
    text(content.caption) ||
    text(content.filename) ||
    (type === 'reaction' ? text(content.emoji, 40) : '') ||
    (type === 'location' &&
    typeof content.latitude === 'number' &&
    typeof content.longitude === 'number'
      ? `Localização: ${content.latitude}, ${content.longitude}`
      : '') ||
    (type && type !== 'text' ? '[Conteúdo do WhatsApp]' : '');
  return {
    id,
    contact,
    bsuid,
    direction,
    timestamp,
    type,
    body: body || null,
    mediaId: phone(content.id),
    replyTo: text(object(message.context).id, 256) || null,
  };
}

function messageEcho(echo: RecordValue) {
  if (echo.type === 'edit' || echo.type === 'revoke') return null;
  const bsuid = whatsappBsuid(echo.to_user_id) ?? whatsappBsuid(echo.to_parent_user_id);
  return archivedMessage(echo, address(echo.to, bsuid), bsuid, 'out');
}

async function archiveMessage(
  env: Env,
  connection: Connection,
  message: ArchivedMessage,
  source: 'history' | 'business_app',
) {
  const { tenant_id: tenant, phone_number_id: phoneId, generation } = connection;
  if (source === 'history') {
    const connected = Date.parse(connection.wa_connected_at);
    if (
      !Number.isFinite(connected) ||
      message.timestamp > connected ||
      message.timestamp < connected - 180 * 24 * hour
    )
      return;
  }
  const conversation = await ensureWhatsAppConversation(env.DB, tenant, phoneId, {
    address: message.contact,
    bsuid: message.bsuid,
  });
  const contact = conversation.external_contact_id;
  const occurred = new Date(message.timestamp).toISOString();
  const insert =
    env.DB.prepare(`INSERT OR IGNORE INTO messages(tenant_id,channel,channel_account_id,conversation_id,
    external_contact_id,contact_wa_id,direction,external_message_id,wa_message_id,body,status,created_at,wa_origin,wa_reply_to_id)
    SELECT ?1,'whatsapp',?2,?3,?4,?4,?5,?6,?6,?7,?8,?9,?10,?13 FROM tenants t
    WHERE t.id=?1 AND t.phone_number_id=?11 AND t.wa_connection_generation=?12 AND ${activeConnection}`).bind(
      tenant,
      conversation.channel_account_id,
      conversation.id,
      contact,
      message.direction,
      message.id,
      message.body,
      message.direction === 'out' ? 'human' : 'answered',
      occurred,
      source,
      phoneId,
      generation,
      source === 'business_app' ? message.replyTo : null,
    );
  await insert.run();
  if (message.mediaId)
    await saveMediaReference(
      env,
      connection,
      message.id,
      message.mediaId,
      message.type,
      message.body,
    );
  else if (source === 'history') await attachPendingMedia(env, connection, message.id);
}

async function saveMediaReference(
  env: Env,
  connection: Connection,
  id: string,
  mediaId: string,
  type: string,
  caption: string | null,
  attach = true,
) {
  if (!['image', 'sticker', 'video', 'audio', 'voice', 'document'].includes(type)) return;
  await env.DB.prepare(`INSERT OR IGNORE INTO whatsapp_history_media(tenant_id,generation,message_id,media_id,media_type,caption)
    SELECT ?1,?2,?3,?4,?5,?6 FROM tenants t WHERE t.id=?1 AND t.wa_connection_generation=?2 AND ${activeConnection}`)
    .bind(connection.tenant_id, connection.generation, id, mediaId, type, caption)
    .run();
  if (attach) await attachPendingMedia(env, connection, id);
}

async function attachPendingMedia(env: Env, connection: Connection, id: string) {
  const row =
    await env.DB.prepare(`SELECT p.media_id,p.media_type,p.caption,m.id FROM whatsapp_history_media p
    JOIN messages m ON m.tenant_id=p.tenant_id AND m.external_message_id=p.message_id AND m.channel='whatsapp'
    JOIN channel_accounts a ON a.id=m.channel_account_id AND a.external_account_id=?4
    WHERE p.tenant_id=?1 AND p.generation=?2 AND p.message_id=?3 AND m.wa_origin IN ('history','business_app') AND m.media_key IS NULL`)
      .bind(connection.tenant_id, connection.generation, id, connection.phone_number_id)
      .first<{ media_id: string; media_type: string; caption: string | null; id: number }>();
  if (!row || !env.MEDIA_BUCKET) return;
  const token = await decryptEncryptedTenantTokenForEnv(connection.access_token_enc, env);
  if (!token) return;
  let media: Awaited<ReturnType<typeof fetchWhatsAppMedia>>;
  try {
    media = await fetchWhatsAppMedia(env, token, row.media_id, 100_000_000);
  } catch (error) {
    if (
      error instanceof Error &&
      /(?:lookup|download) (?:400|404|410)|excede o limite/.test(error.message)
    )
      return;
    throw error;
  }
  const type =
    row.media_type === 'sticker' ? 'image' : row.media_type === 'voice' ? 'audio' : row.media_type;
  const providedMime = (media.mimeType.split(';', 1)[0] ?? '').toLowerCase();
  const mime =
    /^(image\/(jpeg|png|webp|gif)|audio\/[a-z0-9.+-]+|video\/(mp4|3gpp)|text\/plain|application\/(pdf|msword|vnd\.ms-[a-z]+|vnd\.openxmlformats-officedocument\.[a-z.]+))$/.test(
      providedMime,
    )
      ? providedMime
      : 'application/octet-stream';
  const month = new Date().toISOString().slice(0, 7);
  const key = `tenants/${connection.tenant_id}/${month}/wa-sync-${row.id}.${mimeToExtension(mime)}`;
  const options = { httpMetadata: { contentType: mime } };
  if (media.contentLength !== null) {
    await env.MEDIA_BUCKET.put(key, media.stream, options);
  } else if (
    Number.isSafeInteger(media.fileSize) &&
    media.fileSize! > 0 &&
    typeof FixedLengthStream !== 'undefined'
  ) {
    const upload = new FixedLengthStream(media.fileSize!);
    await Promise.all([
      media.stream.pipeTo(upload.writable),
      env.MEDIA_BUCKET.put(key, upload.readable, options),
    ]);
  } else {
    await env.MEDIA_BUCKET.put(key, await readBounded(media.stream, 20 * 1024 * 1024), options);
  }
  const updated =
    await env.DB.prepare(`UPDATE messages SET media_key=?3,media_mime=?4,media_type=?5,
    body=COALESCE(?6,body) WHERE id=?1 AND tenant_id=?2 AND EXISTS(SELECT 1 FROM tenants t
      WHERE t.id=?2 AND t.wa_connection_generation=?7 AND ${activeConnection})`)
      .bind(row.id, connection.tenant_id, key, mime, type, row.caption, connection.generation)
      .run();
  if (!updated.meta.changes) await env.MEDIA_BUCKET.delete(key);
  await env.DB.prepare(
    'DELETE FROM whatsapp_history_media WHERE tenant_id=?1 AND generation=?2 AND message_id=?3',
  )
    .bind(connection.tenant_id, connection.generation, id)
    .run();
}

type ImportField = 'history' | 'smb_app_state_sync' | 'smb_message_echoes';

async function enqueueImport(
  env: Env,
  connection: Connection,
  field: ImportField,
  value: RecordValue,
) {
  if (!env.WA_IMPORT || !env.MEDIA_BUCKET) throw new Error('WA_IMPORT_NOT_CONFIGURED');
  const body = JSON.stringify({ field, value });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const key = `${importPrefix}${connection.tenant_id}/${connection.generation}/${hash}.json`;
  const previous = await env.DB.prepare(
    'SELECT done FROM whatsapp_import_batches WHERE object_key=?1',
  )
    .bind(key)
    .first<number>('done');
  if (previous === 1) return;
  if (previous === null) {
    await env.DB.prepare(`INSERT OR IGNORE INTO whatsapp_import_batches(object_key,tenant_id,generation,phone_number_id,waba_id,field,expires_at)
      VALUES(?1,?2,?3,?4,?5,?6,?7)`)
      .bind(
        key,
        connection.tenant_id,
        connection.generation,
        connection.phone_number_id,
        connection.waba_id,
        field,
        Date.now() + 48 * hour,
      )
      .run();
  }
  if (!(await env.MEDIA_BUCKET.head(key))) {
    await env.MEDIA_BUCKET.put(key, body, { httpMetadata: { contentType: 'application/json' } });
  }
  await env.WA_IMPORT.send({ objectKey: key });
}

export async function receiveWhatsAppCoexistence(env: Env, payload: unknown) {
  const envelope = object(payload);
  if (envelope.object !== 'whatsapp_business_account') return;
  for (const entry of records(envelope.entry)) {
    for (const change of records(entry.changes)) {
      const value = object(change.value);
      if (change.field === 'account_update') {
        await disconnectFromMeta(env, entry, value);
        continue;
      }
      if (
        change.field !== 'history' &&
        change.field !== 'smb_app_state_sync' &&
        change.field !== 'smb_message_echoes'
      )
        continue;
      const waba = phone(entry.id);
      const phoneId = phone(object(value.metadata).phone_number_id);
      if (!waba || !phoneId) continue;
      const connection = await currentConnection(env, waba, phoneId);
      if (!connection) continue;
      const deliveredAt = providerTime(entry.time);
      if (
        deliveredAt &&
        deliveredAt < Math.floor(Date.parse(connection.wa_connected_at) / 1000) * 1000
      )
        continue;
      if (change.field === 'history' && !(await acceptsWhatsAppHistory(env.DB, connection)))
        continue;
      if (change.field === 'smb_message_echoes') {
        const echoes = records(value.message_echoes)
          .map(messageEcho)
          .filter((message) => message !== null);
        for (const message of echoes) {
          await archiveMessage(env, connection, { ...message, mediaId: '' }, 'business_app');
        }
        if (!echoes.some((message) => message.mediaId)) continue;
      }
      await enqueueImport(env, connection, change.field, value);
    }
  }
}

async function importContact(env: Env, connection: Connection, event: RecordValue) {
  if (event.type !== 'contact' || (event.action !== 'add' && event.action !== 'remove')) return;
  const contact = object(event.contact);
  const bsuid = whatsappBsuid(contact.user_id) ?? whatsappBsuid(contact.parent_user_id);
  const id = address(contact.phone_number, bsuid);
  const timestamp = providerTime(object(event.metadata).timestamp);
  if (!id || !timestamp) return;
  await env.DB.prepare(`INSERT INTO whatsapp_contacts(tenant_id,phone_number_id,contact_id,phone,name,username,updated_at,removed,bsuid)
    SELECT ?1,?2,COALESCE((SELECT contact_id FROM whatsapp_contacts WHERE tenant_id=?1 AND phone_number_id=?2
      AND (contact_id=?3 OR contact_id=?10 OR bsuid=?10) ORDER BY (bsuid=?10) DESC,contact_id LIMIT 1),?3),
      ?4,?5,?6,?7,?8,?10 FROM tenants t WHERE t.id=?1 AND t.wa_connection_generation=?9 AND ${activeConnection}
    ON CONFLICT(tenant_id,phone_number_id,contact_id) DO UPDATE SET phone=COALESCE(excluded.phone,whatsapp_contacts.phone),
      name=excluded.name,username=excluded.username,updated_at=excluded.updated_at,removed=excluded.removed,
      bsuid=COALESCE(excluded.bsuid,whatsapp_contacts.bsuid)
    WHERE excluded.updated_at>whatsapp_contacts.updated_at OR
      (excluded.updated_at=whatsapp_contacts.updated_at AND excluded.removed>whatsapp_contacts.removed)`)
    .bind(
      connection.tenant_id,
      connection.phone_number_id,
      id,
      whatsappContactPhone(contact.phone_number),
      text(contact.full_name, 256) || text(contact.first_name, 256) || null,
      text(contact.username, 64) || null,
      timestamp,
      Number(event.action === 'remove'),
      connection.generation,
      bsuid,
    )
    .run();
}

function importOperations(
  field: ImportField,
  value: RecordValue,
  env: Env,
  connection: Connection,
) {
  const operations: (() => Promise<unknown>)[] = [];
  if (field === 'smb_app_state_sync') {
    for (const event of records(value.state_sync))
      operations.push(() => importContact(env, connection, event));
    if (operations.length)
      operations.push(() => setSyncStatus(env.DB, connection, field, 'syncing', 100));
  } else if (field === 'smb_message_echoes') {
    for (const echo of records(value.message_echoes)) {
      const message = messageEcho(echo);
      if (message?.mediaId)
        operations.push(() =>
          saveMediaReference(
            env,
            connection,
            message.id,
            message.mediaId,
            message.type,
            message.body,
          ),
        );
    }
  } else {
    const sender = phone(
      text(object(value.metadata).display_phone_number, 80).replace(/[ .()-]/g, ''),
    );
    for (const history of records(value.history)) {
      const errors = records(history.errors);
      if (errors.length) {
        operations.push(() =>
          setSyncStatus(
            env.DB,
            connection,
            field,
            errors.some((error) => Number(error.code) === 2593109) ? 'declined' : 'failed',
            0,
          ),
        );
        continue;
      }
      for (const thread of records(history.threads)) {
        const context = object(thread.context);
        const threadBsuid = whatsappBsuid(context.user_id) ?? whatsappBsuid(context.parent_user_id);
        const threadPhone = whatsappContactPhone(thread.id) ?? whatsappContactPhone(context.wa_id);
        for (const row of records(thread.messages)) {
          const direction =
            (sender && phone(row.from) === sender) || row.to || row.to_user_id ? 'out' : 'in';
          const bsuid =
            threadBsuid ?? whatsappBsuid(direction === 'out' ? row.to_user_id : row.from_user_id);
          const contact = threadPhone ?? address(direction === 'out' ? row.to : row.from, bsuid);
          const message = archivedMessage(row, contact, bsuid, direction);
          if (message) operations.push(() => archiveMessage(env, connection, message, 'history'));
        }
      }
      const progress = Number(object(history.metadata).progress);
      if (Number.isInteger(progress) && progress >= 0 && progress <= 100) {
        operations.push(() => setSyncStatus(env.DB, connection, field, 'syncing', progress));
      }
    }
    for (const row of records(value.messages)) {
      const id = text(row.id, 256);
      const type = text(row.type, 40);
      const content = object(row[type]);
      const mediaId = phone(content.id);
      if (id && mediaId)
        operations.push(() =>
          saveMediaReference(env, connection, id, mediaId, type, text(content.caption) || null),
        );
    }
  }
  return operations;
}

export async function processWhatsAppImport(env: Env, objectKey: string) {
  if (!objectKey.startsWith(importPrefix) || !env.MEDIA_BUCKET || !env.WA_IMPORT)
    throw new Error('WA_IMPORT_NOT_CONFIGURED');
  const now = Date.now();
  const lease = crypto.randomUUID();
  const row = await env.DB.prepare(`UPDATE whatsapp_import_batches SET lease_until=?2,lease_token=?3
    WHERE object_key=?1 AND lease_until<=?4 AND expires_at>?4 AND done=0 RETURNING *`)
    .bind(objectKey, now + 10 * 60_000, lease, now)
    .first<Connection & { position: number }>();
  if (!row) {
    const busy = await env.DB.prepare(
      'SELECT 1 AS busy FROM whatsapp_import_batches WHERE object_key=?1 AND done=0 AND expires_at>?2',
    )
      .bind(objectKey, now)
      .first();
    return busy ? 'busy' : 'done';
  }
  let next: number | null = null;
  try {
    const connection = await currentConnection(env, row.waba_id, row.phone_number_id);
    if (connection?.tenant_id === row.tenant_id && connection.generation === row.generation) {
      const object = await env.MEDIA_BUCKET.get(objectKey);
      if (!object) throw new Error('WA_IMPORT_OBJECT_MISSING');
      const { field, value } = await object.json<{ field: ImportField; value: RecordValue }>();
      if (field !== 'history' || (await acceptsWhatsAppHistory(env.DB, connection))) {
        const operations = importOperations(field, value, env, connection);
        const end = Math.min(operations.length, row.position + 12);
        for (let index = row.position; index < end; index++) {
          const operation = operations[index];
          if (operation) await operation();
        }
        if (end < operations.length) next = end;
      }
    }
    if (next !== null) {
      await env.DB.prepare(
        'UPDATE whatsapp_import_batches SET position=?3 WHERE object_key=?1 AND lease_token=?2',
      )
        .bind(objectKey, lease, next)
        .run();
      await env.WA_IMPORT.send({ objectKey });
    } else {
      await env.DB.prepare(
        'UPDATE whatsapp_import_batches SET done=1 WHERE object_key=?1 AND lease_token=?2',
      )
        .bind(objectKey, lease)
        .run();
      await env.MEDIA_BUCKET.delete(objectKey).catch((error) =>
        logWarn('WA_IMPORT_CLEANUP_PENDING', {
          tenant_id: row.tenant_id,
          channel: 'whatsapp',
          queue: 'pazo-whatsapp-import',
          error,
        }),
      );
    }
  } finally {
    await env.DB.prepare(
      'UPDATE whatsapp_import_batches SET lease_until=0,lease_token=NULL WHERE object_key=?1 AND lease_token=?2',
    )
      .bind(objectKey, lease)
      .run();
  }
  return 'done';
}

export async function markWhatsAppImportExhausted(env: Env, objectKey: string) {
  await env.DB.prepare(`UPDATE whatsapp_sync SET status='failed',updated_at=?2
    WHERE status IN ('requesting','syncing') AND EXISTS(SELECT 1 FROM whatsapp_import_batches b
      WHERE b.object_key=?1 AND b.done=0 AND b.tenant_id=whatsapp_sync.tenant_id
        AND b.generation=whatsapp_sync.generation AND b.field=whatsapp_sync.kind)`)
    .bind(objectKey, Date.now())
    .run();
}

export async function purgeWhatsAppSignupData(env: Env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      'DELETE FROM whatsapp_signup_attempts WHERE expires_at<=?1 AND lease_until<=?1',
    ).bind(now),
    env.DB.prepare('DELETE FROM whatsapp_pin_limits WHERE window_start<=?1').bind(now - hour),
    env.DB.prepare(`DELETE FROM whatsapp_history_media WHERE NOT EXISTS(SELECT 1 FROM tenants t
      WHERE t.id=tenant_id AND t.wa_connection_generation=generation AND ${activeConnection})`),
  ]);
  if (!env.MEDIA_BUCKET) return;
  const { results } = await env.DB.prepare(
    'SELECT object_key FROM whatsapp_import_batches WHERE expires_at<=?1 LIMIT 200',
  )
    .bind(now)
    .all<{ object_key: string }>();
  if (results.length) {
    await env.MEDIA_BUCKET.delete(results.map((row) => row.object_key));
    await env.DB.batch(
      results.map((row) =>
        env.DB.prepare('DELETE FROM whatsapp_import_batches WHERE object_key=?1').bind(
          row.object_key,
        ),
      ),
    );
  }
}

export async function searchWhatsAppContacts(db: D1Database, tenantId: string, query: string) {
  const normalized = query.trim().slice(0, 128);
  if (normalized.length < 2) return [];
  const { results } = await db
    .prepare(`SELECT c.contact_id,c.phone,c.name,c.username
    FROM whatsapp_contacts c JOIN tenants t ON t.id=c.tenant_id AND t.phone_number_id=c.phone_number_id
    WHERE c.tenant_id=?1 AND c.removed=0 AND ${activeConnection}
      AND (instr(lower(c.name),lower(?2))>0 OR instr(lower(c.username),lower(?2))>0
        OR (?3<>'' AND instr(c.phone,?3)>0))
    ORDER BY c.name,c.phone,c.contact_id LIMIT 30`)
    .bind(tenantId, normalized.replace(/^@/, ''), normalized.replace(/\D/g, ''))
    .all<{
      contact_id: string;
      phone: string | null;
      name: string | null;
      username: string | null;
    }>();
  return results;
}

export async function openWhatsAppPhone(db: D1Database, tenantId: string, phone: string) {
  const account = await db
    .prepare(`SELECT phone_number_id FROM tenants
    WHERE id=?1 AND active=1 AND phone_number_id IS NOT NULL
      AND wa_health_status<>'disconnected'`)
    .bind(tenantId)
    .first<string>('phone_number_id');
  if (!account || !isConfiguredPhoneNumberId(account)) return null;
  return ensureWhatsAppConversation(db, tenantId, account, { address: phone });
}

export async function openWhatsAppContact(db: D1Database, tenantId: string, contactId: string) {
  const contact = await db
    .prepare(`SELECT c.contact_id,c.name,c.username,c.phone_number_id,c.phone,c.bsuid FROM whatsapp_contacts c
    JOIN tenants t ON t.id=c.tenant_id AND t.phone_number_id=c.phone_number_id
    WHERE c.tenant_id=?1 AND c.contact_id=?2 AND c.removed=0 AND ${activeConnection}`)
    .bind(tenantId, contactId)
    .first<{
      contact_id: string;
      name: string | null;
      phone_number_id: string;
      phone: string | null;
      bsuid: string | null;
      username: string | null;
    }>();
  if (!contact) return null;
  return ensureWhatsAppConversation(db, tenantId, contact.phone_number_id, {
    address: contact.phone ?? contact.contact_id,
    bsuid: contact.bsuid,
    name: contact.name,
    username: contact.username,
  });
}
