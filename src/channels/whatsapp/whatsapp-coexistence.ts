import { isConfiguredPhoneNumberId } from '../../account';
import { decryptEncryptedTenantTokenForEnv } from '../../account';
import { mimeToExtension } from '../../shared/media';
import { readBounded } from '../../shared/http';
import type { Env, Tenant } from '../../shared/types';
import { ensureWhatsAppConversation } from '../core/channel-conversations-repo';
import { whatsappBsuid, whatsappContactPhone } from './whatsapp-address';
import { fetchWhatsAppMedia, whatsappGraphPost } from './whatsapp';
import {
  acceptsWhatsAppHistorySync,
  advanceWhatsAppImportBatchPosition,
  attachMediaToArchivedMessage,
  claimWhatsAppImportBatch,
  claimWhatsAppSyncJob,
  completeWhatsAppImportBatch,
  deleteWhatsAppHistoryMediaReference,
  deleteWhatsAppImportBatchesByKeys,
  disconnectCoexistenceTenantFromMeta,
  findActiveWhatsAppCoexistenceConnection,
  findActiveWhatsAppContactById,
  findConnectedWhatsAppPhoneNumberId,
  findPendingWhatsAppHistoryMedia,
  findWhatsAppImportBatchDone,
  insertArchivedWhatsAppMessage,
  insertWhatsAppHistoryMediaReference,
  insertWhatsAppImportBatch,
  isWhatsAppImportBatchBusy,
  listExpiredWhatsAppImportBatchKeys,
  listPendingWhatsAppSyncJobs,
  listWhatsAppSyncStatus,
  markWhatsAppSyncFailedForBatch,
  purgeExpiredWhatsAppSignupState,
  reconcileWhatsAppSyncStatuses,
  releaseWhatsAppImportBatchLease,
  searchActiveWhatsAppContacts,
  updateWhatsAppSyncJobAfterRequest,
  updateWhatsAppSyncProgress,
  upsertWhatsAppCoexistenceContact,
  type WhatsAppCoexistenceConnection,
  type WhatsAppImportField,
} from './whatsapp-coexistence-repo';
import { logWarn } from '../../shared/log';

const hour = 3600_000;
const idPattern = /^\d{1,32}$/;
const importPrefix = 'whatsapp-sync/';

type Connection = WhatsAppCoexistenceConnection;
type ImportField = WhatsAppImportField;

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
  return listWhatsAppSyncStatus(db, tenant.id, tenant.wa_connection_generation ?? 0);
}

export async function processWhatsAppSyncRequests(env: Env, tenantId?: string) {
  const now = Date.now();
  await reconcileWhatsAppSyncStatuses(env.DB, now, now - 300_000, 24 * hour);
  const results = await listPendingWhatsAppSyncJobs(env.DB, now, tenantId);
  for (const job of results) {
    const claimed = await claimWhatsAppSyncJob(
      env.DB,
      job.tenant_id,
      job.generation,
      job.kind,
      Date.now(),
    );
    if (!claimed) continue;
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
    await updateWhatsAppSyncJobAfterRequest(
      env.DB,
      job.tenant_id,
      job.generation,
      job.kind,
      status,
      requestId || null,
      Date.now() + (status === 'pending' ? 60_000 : 0),
    );
  }
}

async function disconnectFromMeta(env: Env, entry: RecordValue, value: RecordValue) {
  if (value.event !== 'PARTNER_REMOVED' && value.event !== 'ACCOUNT_OFFBOARDED') return;
  const waba =
    phone(object(value.waba_info).waba_id) ||
    (value.event === 'ACCOUNT_OFFBOARDED' ? phone(entry.id) : '');
  const timestamp = providerTime(entry.time);
  if (!waba || !timestamp) return;
  const phoneId = phone(object(value.metadata).phone_number_id) || phone(value.phone_number_id);
  await disconnectCoexistenceTenantFromMeta(
    env.DB,
    waba,
    phoneId,
    Math.floor(timestamp / 1000),
    new Date(timestamp).toISOString(),
  );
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
  await insertArchivedWhatsAppMessage(env.DB, {
    tenantId: tenant,
    channelAccountId: conversation.channel_account_id,
    conversationId: conversation.id,
    contact,
    direction: message.direction,
    externalMessageId: message.id,
    body: message.body,
    status: message.direction === 'out' ? 'human' : 'answered',
    occurredAt: occurred,
    source,
    phoneNumberId: phoneId,
    generation,
    replyToId: source === 'business_app' ? message.replyTo : null,
  });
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
  await insertWhatsAppHistoryMediaReference(env.DB, connection, id, mediaId, type, caption);
  if (attach) await attachPendingMedia(env, connection, id);
}

async function attachPendingMedia(env: Env, connection: Connection, id: string) {
  const row = await findPendingWhatsAppHistoryMedia(env.DB, connection, id);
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
  const updated = await attachMediaToArchivedMessage(env.DB, {
    messageRowId: row.id,
    tenantId: connection.tenant_id,
    key,
    mime,
    type,
    caption: row.caption,
    generation: connection.generation,
  });
  if (!updated) await env.MEDIA_BUCKET.delete(key);
  await deleteWhatsAppHistoryMediaReference(env.DB, connection, id);
}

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
  const previous = await findWhatsAppImportBatchDone(env.DB, key);
  if (previous === 1) return;
  if (previous === null) {
    await insertWhatsAppImportBatch(env.DB, {
      objectKey: key,
      tenantId: connection.tenant_id,
      generation: connection.generation,
      phoneNumberId: connection.phone_number_id,
      wabaId: connection.waba_id,
      field,
      expiresAt: Date.now() + 48 * hour,
    });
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
      const connection = await findActiveWhatsAppCoexistenceConnection(env.DB, waba, phoneId);
      if (!connection) continue;
      const deliveredAt = providerTime(entry.time);
      if (
        deliveredAt &&
        deliveredAt < Math.floor(Date.parse(connection.wa_connected_at) / 1000) * 1000
      )
        continue;
      if (change.field === 'history' && !(await acceptsWhatsAppHistorySync(env.DB, connection)))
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
  await upsertWhatsAppCoexistenceContact(env.DB, {
    tenantId: connection.tenant_id,
    phoneNumberId: connection.phone_number_id,
    contactId: id,
    phone: whatsappContactPhone(contact.phone_number),
    name: text(contact.full_name, 256) || text(contact.first_name, 256) || null,
    username: text(contact.username, 64) || null,
    updatedAt: timestamp,
    removed: Number(event.action === 'remove'),
    generation: connection.generation,
    bsuid,
  });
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
      operations.push(() => updateWhatsAppSyncProgress(env.DB, connection, field, 'syncing', 100));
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
          updateWhatsAppSyncProgress(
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
        operations.push(() =>
          updateWhatsAppSyncProgress(env.DB, connection, field, 'syncing', progress),
        );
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
  const row = await claimWhatsAppImportBatch(env.DB, objectKey, now + 10 * 60_000, lease, now);
  if (!row) {
    const busy = await isWhatsAppImportBatchBusy(env.DB, objectKey, now);
    return busy ? 'busy' : 'done';
  }
  let next: number | null = null;
  try {
    const connection = await findActiveWhatsAppCoexistenceConnection(
      env.DB,
      row.waba_id,
      row.phone_number_id,
    );
    if (connection?.tenant_id === row.tenant_id && connection.generation === row.generation) {
      const object = await env.MEDIA_BUCKET.get(objectKey);
      if (!object) throw new Error('WA_IMPORT_OBJECT_MISSING');
      const { field, value } = await object.json<{ field: ImportField; value: RecordValue }>();
      if (field !== 'history' || (await acceptsWhatsAppHistorySync(env.DB, connection))) {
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
      await advanceWhatsAppImportBatchPosition(env.DB, objectKey, lease, next);
      await env.WA_IMPORT.send({ objectKey });
    } else {
      await completeWhatsAppImportBatch(env.DB, objectKey, lease);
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
    await releaseWhatsAppImportBatchLease(env.DB, objectKey, lease);
  }
  return 'done';
}

export async function markWhatsAppImportExhausted(env: Env, objectKey: string) {
  await markWhatsAppSyncFailedForBatch(env.DB, objectKey, Date.now());
}

export async function purgeWhatsAppSignupData(env: Env) {
  const now = Date.now();
  await purgeExpiredWhatsAppSignupState(env.DB, now, now - hour);
  if (!env.MEDIA_BUCKET) return;
  const results = await listExpiredWhatsAppImportBatchKeys(env.DB, now);
  if (results.length) {
    const keys = results.map((row) => row.object_key);
    await env.MEDIA_BUCKET.delete(keys);
    await deleteWhatsAppImportBatchesByKeys(env.DB, keys);
  }
}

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

export async function openWhatsAppPhone(db: D1Database, tenantId: string, phone: string) {
  const account = await findConnectedWhatsAppPhoneNumberId(db, tenantId);
  if (!account || !isConfiguredPhoneNumberId(account)) return null;
  return ensureWhatsAppConversation(db, tenantId, account, { address: phone });
}

export async function openWhatsAppContact(db: D1Database, tenantId: string, contactId: string) {
  const contact = await findActiveWhatsAppContactById(db, tenantId, contactId);
  if (!contact) return null;
  return ensureWhatsAppConversation(db, tenantId, contact.phone_number_id, {
    address: contact.phone ?? contact.contact_id,
    bsuid: contact.bsuid,
    name: contact.name,
    username: contact.username,
  });
}
