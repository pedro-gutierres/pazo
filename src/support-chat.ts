import { isSuperAdminAuthorized } from './auth';
import { authenticateAccount } from './api-auth';
import {
  ASSISTANT_REQUEST_LEASE_MS, MAX_ASSISTANT_MESSAGE_LENGTH, assistantDigest, assistantRequestMismatch,
  assistantRequestPending, assistantResponse, assistantTemporarilyLimited, assistantUnavailable,
  isAssistantRequestId, readAssistantBody,
} from './assistant-http';
import { askSupportAssistant } from './support-ai';
import { redactAssistantText } from './assistant-text';
import {
  archiveSupportThread, ensureSupportThread, getActiveSupportThread, getSupportMessages, getSupportState,
} from './support-store';
import type { Env } from './types';

type SupportRequest = {
  thread_id: string;
  payload_hash: string;
  status: 'pending' | 'completed' | 'failed';
  lease_until: number;
};

const REQUEST_KEY = 'user_id=?1 AND request_id=?2';
const ACTIVE_ACCOUNT_THREAD = `EXISTS(SELECT 1 FROM support_threads th JOIN users u ON u.id=th.user_id
  WHERE th.id=support_chat_requests.thread_id AND th.user_id=?1 AND th.active=1 AND u.active=1)`;

function readRequest(db: D1Database, userId: number, requestId: string) {
  return db.prepare(`SELECT thread_id,payload_hash,status,lease_until FROM support_chat_requests WHERE ${REQUEST_KEY}`)
    .bind(userId, requestId).first<SupportRequest>();
}

function threadChanged() {
  return assistantResponse({ error: 'A conversa mudou. Abra a conversa atual e tente novamente.', code: 'SUPPORT_THREAD_CHANGED' }, 409);
}

export async function handleSupport(request: Request, env: Env, url: URL) {
  try {
    const account = await authenticateAccount(request, env);
    if ('response' in account) return account.response;
    if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) {
      return assistantResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);
    }

    const userId = account.user.id;
    if (url.pathname === '/api/support' && request.method === 'GET') {
      const cursor = url.searchParams.get('before');
      const before = cursor === null ? undefined : Number(cursor);
      if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) {
        return assistantResponse({ error: 'Página inválida.' }, 400);
      }
      return assistantResponse(await getSupportState(env.DB, userId, before));
    }
    if (request.method === 'POST') {
      if (url.pathname === '/api/support/chat') return await sendSupportMessage(request, env, userId);
      if (url.pathname === '/api/support/reset') return await resetSupportThread(request, env.DB, userId);
    }
    return assistantResponse({ error: 'Rota de suporte indisponível.' }, 404);
  } catch {
    console.error('[SUPPORT] request could not be completed');
    return assistantResponse({ error: 'Não foi possível acessar o suporte agora. Tente novamente.' }, 503);
  }
}

async function resetSupportThread(request: Request, db: D1Database, userId: number) {
  const body = await readAssistantBody(request);
  if (body instanceof Response) return body;
  const current = await getActiveSupportThread(db, userId);
  if (body.threadId !== (current?.id ?? null) || (current && !(await archiveSupportThread(db, userId, current.id)))) {
    return threadChanged();
  }
  return assistantResponse(await getSupportState(db, userId));
}

async function sendSupportMessage(request: Request, env: Env, userId: number) {
  const body = await readAssistantBody(request, 16_000);
  if (body instanceof Response) return body;
  const requestId = body.requestId;
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const requestedThread = body.threadId ?? null;
  if (!isAssistantRequestId(requestId) || !message || message.length > MAX_ASSISTANT_MESSAGE_LENGTH
    || (requestedThread !== null && (typeof requestedThread !== 'string' || requestedThread.length > 100))) {
    return assistantResponse({ error: 'Envie uma mensagem válida com até 2.000 caracteres.' }, 400);
  }

  const db = env.DB;
  const safeMessage = redactAssistantText(message);
  const hash = await assistantDigest(new TextEncoder().encode(JSON.stringify([requestedThread, safeMessage])));
  const existing = await readRequest(db, userId, requestId);
  if (existing && existing.payload_hash !== hash) return assistantRequestMismatch();

  const activeThread = await getActiveSupportThread(db, userId);
  if ((existing && activeThread?.id !== existing.thread_id)
    || (requestedThread && activeThread?.id !== requestedThread)) return threadChanged();
  if (existing?.status === 'completed') return assistantResponse(await getSupportState(db, userId));

  const now = Date.now();
  if (existing?.status === 'pending' && existing.lease_until > now) return assistantRequestPending();
  const thread = activeThread ?? await ensureSupportThread(db, userId);
  if (!thread) return threadChanged();
  if (existing) {
    const latest = await db.prepare(`SELECT request_id FROM support_messages
      WHERE thread_id=?1 AND role='user' ORDER BY id DESC LIMIT 1`).bind(thread.id).first<string>('request_id');
    if (latest !== requestId) return threadChanged();
  }
  const lease = crypto.randomUUID();
  const leaseUntil = now + ASSISTANT_REQUEST_LEASE_MS;

  try {
    const operation = existing
      ? db.prepare(`UPDATE support_chat_requests SET status='pending',lease=?3,lease_until=?4,updated_at=?5
          WHERE ${REQUEST_KEY} AND (status='failed' OR (status='pending' AND lease_until<=?5))
          AND ${ACTIVE_ACCOUNT_THREAD}
          AND request_id=(SELECT request_id FROM support_messages
            WHERE thread_id=support_chat_requests.thread_id AND role='user' ORDER BY id DESC LIMIT 1)`)
        .bind(userId, requestId, lease, leaseUntil, now)
      : db.prepare(`INSERT INTO support_chat_requests
          (user_id,request_id,thread_id,payload_hash,message,status,lease,lease_until,updated_at)
          VALUES(?1,?2,?3,?4,?5,'pending',?6,?7,?8)
          ON CONFLICT(user_id,request_id) DO NOTHING`)
        .bind(userId, requestId, thread.id, hash, safeMessage, lease, leaseUntil, now);
    if (!(await operation.run()).meta.changes) return assistantRequestPending();
  } catch (error) {
    const reason = String(error);
    if (reason.includes('SUPPORT_BUSY')) {
      return await readRequest(db, userId, requestId) ? assistantRequestPending() : assistantTemporarilyLimited(3);
    }
    if (reason.includes('SUPPORT_RATE_LIMIT')) return assistantTemporarilyLimited(60);
    if (reason.includes('SUPPORT_THREAD_CHANGED')) return threadChanged();
    throw error;
  }

  try {
    const history = await getSupportMessages(db, thread.id, 12);
    const reply = (await askSupportAssistant(env, history.map(({ role, content }) => ({ role, content })))).trim();
    if (!reply) throw new Error('SUPPORT_EMPTY_REPLY');
    const updated = await db.prepare(`UPDATE support_chat_requests SET status='completed',updated_at=?4,reply=?5
      WHERE ${REQUEST_KEY} AND lease=?3 AND status='pending' AND ${ACTIVE_ACCOUNT_THREAD}`)
      .bind(userId, requestId, lease, Date.now(), reply).run();
    if (updated.meta.changes) return assistantResponse(await getSupportState(db, userId));
  } catch {
    await failRequest(db, userId, requestId, lease);
    console.warn('[SUPPORT] assistant response unavailable');
    return assistantUnavailable(true);
  }
  await failRequest(db, userId, requestId, lease);
  return threadChanged();
}

function failRequest(db: D1Database, userId: number, requestId: string, lease: string) {
  return db.prepare(`UPDATE support_chat_requests SET status='failed',updated_at=?4
    WHERE ${REQUEST_KEY} AND status='pending' AND lease=?3`).bind(userId, requestId, lease, Date.now()).run();
}
