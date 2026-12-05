import { authenticateAccount } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import { isSuperAdminAuthorized } from '../account/auth';
import {
  ASSISTANT_REQUEST_LEASE_MS,
  MAX_ASSISTANT_MESSAGE_LENGTH,
  assistantDigest,
  assistantRequestMismatch,
  assistantRequestPending,
  assistantResponse,
  assistantTemporarilyLimited,
  assistantUnavailable,
  isAssistantRequestId,
  readAssistantBody,
} from '../shared/assistant-http';
import { answerSupportWithTitle, askSupportAssistant } from './ai';
import { redactAssistantText } from '../attendance/text';
import {
  getSupportMessages,
  getSupportState,
  getSupportThread,
  listSupportThreads,
  parseSupportCursor,
  supportCutoff,
  supportTitle,
} from './store';
import type { Env } from '../shared/types';
import { logError, logWarn } from '../shared/log';

interface SupportRequest {
  thread_id: string;
  payload_hash: string;
  status: 'pending' | 'completed' | 'failed';
  lease_until: number;
}

const REQUEST_KEY = 'user_id=?1 AND request_id=?2';
const OWNED_THREAD = `EXISTS(SELECT 1 FROM support_threads th JOIN users u ON u.id=th.user_id
  WHERE th.id=support_chat_requests.thread_id AND th.user_id=?1 AND th.updated_at>?6 AND u.active=1)`;
const LATEST_QUESTION = `request_id=(SELECT request_id FROM support_messages
  WHERE thread_id=support_chat_requests.thread_id AND role='user' ORDER BY id DESC LIMIT 1)`;

function readRequest(db: D1Database, userId: number, requestId: string) {
  return db
    .prepare(
      `SELECT thread_id,payload_hash,status,lease_until FROM support_chat_requests WHERE ${REQUEST_KEY}`,
    )
    .bind(userId, requestId)
    .first<SupportRequest>();
}

function unavailableThread() {
  return assistantResponse(
    { error: 'Conversa indisponível.', code: 'SUPPORT_THREAD_NOT_FOUND' },
    404,
  );
}

function threadChanged() {
  return assistantResponse(
    {
      error: 'A conversa mudou. Abra a conversa atual e tente novamente.',
      code: 'SUPPORT_THREAD_CHANGED',
    },
    409,
  );
}

function validThreadId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
}

async function conversationResponse(
  db: D1Database,
  userId: number,
  threadId: string,
  before?: number,
) {
  const state = await getSupportState(db, userId, threadId, before);
  return state ? assistantResponse(state) : unavailableThread();
}

export async function handleSupport(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
  portal?: RequestPortalContext,
) {
  try {
    const account = await authenticateAccount(request, env, portal);
    if ('response' in account) return account.response;
    if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) {
      return assistantResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);
    }

    const userId = account.user.id;
    if (request.method === 'GET') {
      const cursor = url.searchParams.get('before');
      if (url.pathname === '/api/support/conversations') {
        const before = cursor === null ? null : parseSupportCursor(cursor);
        if (cursor !== null && !before)
          return assistantResponse({ error: 'Página inválida.' }, 400);
        return assistantResponse(await listSupportThreads(env.DB, userId, before));
      }
      if (url.pathname === '/api/support') {
        const before = cursor === null ? undefined : Number(cursor);
        const threadId = url.searchParams.get('threadId');
        if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) {
          return assistantResponse({ error: 'Página inválida.' }, 400);
        }
        if (threadId === null && before === undefined)
          return assistantResponse({ threadId: null, messages: [], before: null });
        return validThreadId(threadId)
          ? await conversationResponse(env.DB, userId, threadId, before)
          : unavailableThread();
      }
    }
    if (url.pathname === '/api/support/chat' && request.method === 'POST') {
      const work = sendSupportMessage(request, env, userId);
      ctx?.waitUntil(
        work.then(
          () => undefined,
          () => undefined,
        ),
      );
      return await work;
    }
    return assistantResponse({ error: 'Rota de suporte indisponível.' }, 404);
  } catch (error) {
    logError('SUPPORT_REQUEST_FAILED', { error });
    return assistantResponse(
      { error: 'Não foi possível acessar o suporte agora. Tente novamente.' },
      503,
    );
  }
}

async function sendSupportMessage(request: Request, env: Env, userId: number) {
  const body = await readAssistantBody(request, 16_000);
  if (body instanceof Response) return body;
  const { requestId } = body;
  const requestedThread = body.threadId ?? null;
  const retrySaved = body.message === undefined && validThreadId(requestedThread);
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (
    !isAssistantRequestId(requestId) ||
    (!retrySaved && !message) ||
    message.length > MAX_ASSISTANT_MESSAGE_LENGTH ||
    (requestedThread !== null && !validThreadId(requestedThread))
  ) {
    return assistantResponse({ error: 'Envie uma mensagem válida com até 2.000 caracteres.' }, 400);
  }

  const db = env.DB;
  const existing = await readRequest(db, userId, requestId);
  if (retrySaved && !existing) return unavailableThread();
  const safeMessage = redactAssistantText(message);
  const screen = typeof body.screen === 'string' ? body.screen : undefined;
  const hash =
    retrySaved && existing
      ? existing.payload_hash
      : await assistantDigest(
          new TextEncoder().encode(JSON.stringify([requestedThread, safeMessage])),
        );
  if (existing && existing.payload_hash !== hash) return assistantRequestMismatch();
  if (existing && requestedThread !== null && existing.thread_id !== requestedThread)
    return unavailableThread();

  const now = Date.now();
  const threadId = existing?.thread_id ?? requestedThread ?? crypto.randomUUID();
  const thread = await getSupportThread(db, userId, threadId, now);
  const create = !existing && (requestedThread === null || body.newThread === true);
  if (create ? Boolean(thread) : !thread) return unavailableThread();
  if (existing?.status === 'completed') return conversationResponse(db, userId, threadId);
  if (existing?.status === 'pending' && existing.lease_until > now)
    return assistantRequestPending();

  const lease = crypto.randomUUID();
  const leaseUntil = now + ASSISTANT_REQUEST_LEASE_MS;
  try {
    if (existing) {
      const result = await db
        .prepare(`UPDATE support_chat_requests SET status='pending',lease=?3,lease_until=?4,updated_at=?5
        WHERE ${REQUEST_KEY} AND (status='failed' OR (status='pending' AND lease_until<=?5))
          AND ${OWNED_THREAD} AND ${LATEST_QUESTION}`)
        .bind(userId, requestId, lease, leaseUntil, now, supportCutoff(now))
        .run();
      if (!result.meta.changes) {
        const current = await readRequest(db, userId, requestId);
        if (current?.status === 'completed') return conversationResponse(db, userId, threadId);
        return current?.status === 'pending' && current.lease_until > now
          ? assistantRequestPending()
          : threadChanged();
      }
    } else {
      // Gatilhos na inserção: `support_chat_reserve` valida thread/rate-limit e `support_chat_inserted`
      // grava a pergunta em `support_messages` (que aciona `support_message_activity`).
      const insert = db
        .prepare(`INSERT INTO support_chat_requests
        (user_id,request_id,thread_id,payload_hash,message,status,lease,lease_until,updated_at)
        VALUES(?1,?2,?3,?4,?5,'pending',?6,?7,?8)`)
        .bind(userId, requestId, threadId, hash, safeMessage, lease, leaseUntil, now);
      if (create) {
        await db.batch([
          db
            .prepare('INSERT INTO support_threads(id,user_id,updated_at) VALUES(?1,?2,?3)')
            .bind(threadId, userId, new Date(now).toISOString()),
          insert,
        ]);
      } else await insert.run();
    }
  } catch (error) {
    const reason = String(error);
    if (reason.includes('SUPPORT_RATE_LIMIT')) return assistantTemporarilyLimited(60);
    if (reason.includes('SUPPORT_THREAD_CHANGED')) return unavailableThread();
    if (reason.includes('SUPPORT_BUSY') || reason.includes('UNIQUE constraint failed')) {
      const current = await readRequest(db, userId, requestId);
      if (current) {
        if (current.payload_hash !== hash) return assistantRequestMismatch();
        if (current.status === 'completed')
          return conversationResponse(db, userId, current.thread_id);
        return assistantRequestPending();
      }
      return reason.includes('SUPPORT_BUSY') ? assistantTemporarilyLimited(3) : unavailableThread();
    }
    throw error;
  }

  try {
    const history = (await getSupportMessages(db, threadId, 12)).map(({ role, content }) => ({
      role,
      content,
    }));
    const hasAnswer =
      thread &&
      !thread.title &&
      (await db
        .prepare(`SELECT 1 FROM support_messages
      WHERE thread_id=?1 AND role='assistant' LIMIT 1`)
        .bind(threadId)
        .first());
    const firstQuestion = thread?.firstQuestion ?? safeMessage;
    const needsTitle = !thread?.title && !hasAnswer;
    const { reply, title } = needsTitle
      ? await answerSupportWithTitle(env, history, firstQuestion, screen)
      : { reply: await askSupportAssistant(env, history, screen), title: null };
    if (!reply) throw new Error('SUPPORT_EMPTY_REPLY');
    const completedAt = Date.now();
    // Ao passar para `completed`, o gatilho `support_chat_answered` grava a resposta em `support_messages`.
    const update = db
      .prepare(`UPDATE support_chat_requests SET status='completed',updated_at=?4,reply=?5
      WHERE ${REQUEST_KEY} AND lease=?3 AND status='pending' AND ${OWNED_THREAD} AND ${LATEST_QUESTION}`)
      .bind(userId, requestId, lease, completedAt, reply, supportCutoff(completedAt));
    const results = needsTitle
      ? await db.batch([
          update,
          db
            .prepare(`UPDATE support_threads SET title=?1 WHERE id=?2 AND title IS NULL
        AND EXISTS(SELECT 1 FROM support_chat_requests WHERE user_id=?3 AND request_id=?4 AND lease=?5 AND status='completed')`)
            .bind(title ?? supportTitle(firstQuestion), threadId, userId, requestId, lease),
        ])
      : [await update.run()];
    if (results[0]?.meta.changes) return await conversationResponse(db, userId, threadId);
  } catch (error) {
    await failRequest(db, userId, requestId, lease);
    logWarn('SUPPORT_ASSISTANT_UNAVAILABLE', { error, details: { user_id: userId } });
    return assistantUnavailable(true);
  }
  await failRequest(db, userId, requestId, lease);
  return threadChanged();
}

function failRequest(db: D1Database, userId: number, requestId: string, lease: string) {
  return db
    .prepare(`UPDATE support_chat_requests SET status='failed',updated_at=?4
    WHERE ${REQUEST_KEY} AND status='pending' AND lease=?3`)
    .bind(userId, requestId, lease, Date.now())
    .run();
}
