import { authenticateAccount } from '../account';
import type { RequestPortalContext } from '../account';
import { isSuperAdminAuthorized } from '../account';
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
import { redactAssistantText } from '../shared/text-sanitize';
import {
  getSupportMessages,
  getSupportState,
  getSupportThread,
  listSupportThreads,
  parseSupportCursor,
  supportCutoff,
  supportTitle,
} from './store';
import {
  completeSupportRequest,
  createSupportRequest,
  failSupportRequest,
  findSupportRequest,
  hasAssistantReplyInThread,
  retrySupportRequest,
} from './support-repo';
import type { Env } from '../shared/types';
import { logError, logWarn } from '../shared/log';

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
  const existing = await findSupportRequest(db, userId, requestId);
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
      const retried = await retrySupportRequest(db, {
        userId,
        requestId,
        lease,
        leaseUntil,
        now,
        cutoffIso: supportCutoff(now),
      });
      if (!retried) {
        const current = await findSupportRequest(db, userId, requestId);
        if (current?.status === 'completed') return conversationResponse(db, userId, threadId);
        return current?.status === 'pending' && current.lease_until > now
          ? assistantRequestPending()
          : threadChanged();
      }
    } else {
      await createSupportRequest(db, {
        userId,
        requestId,
        threadId,
        payloadHash: hash,
        safeMessage,
        lease,
        leaseUntil,
        now,
        createThread: create,
      });
    }
  } catch (error) {
    const reason = String(error);
    if (reason.includes('SUPPORT_RATE_LIMIT')) return assistantTemporarilyLimited(60);
    if (reason.includes('SUPPORT_THREAD_CHANGED')) return unavailableThread();
    if (reason.includes('SUPPORT_BUSY') || reason.includes('UNIQUE constraint failed')) {
      const current = await findSupportRequest(db, userId, requestId);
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
    const hasAnswer = thread && !thread.title && (await hasAssistantReplyInThread(db, threadId));
    const firstQuestion = thread?.firstQuestion ?? safeMessage;
    const needsTitle = !thread?.title && !hasAnswer;
    const { reply, title } = needsTitle
      ? await answerSupportWithTitle(env, history, firstQuestion, screen)
      : { reply: await askSupportAssistant(env, history, screen), title: null };
    if (!reply) throw new Error('SUPPORT_EMPTY_REPLY');
    const completedAt = Date.now();
    const completed = await completeSupportRequest(db, {
      userId,
      requestId,
      threadId,
      lease,
      completedAt,
      reply,
      cutoffIso: supportCutoff(completedAt),
      titleToSet: needsTitle ? (title ?? supportTitle(firstQuestion)) : null,
    });
    if (completed) return await conversationResponse(db, userId, threadId);
  } catch (error) {
    await failSupportRequest(db, userId, requestId, lease);
    logWarn('SUPPORT_ASSISTANT_UNAVAILABLE', { error, details: { user_id: userId } });
    return assistantUnavailable(true);
  }
  await failSupportRequest(db, userId, requestId, lease);
  return threadChanged();
}
