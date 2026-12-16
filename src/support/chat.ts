import type { RouteReply } from '../shared/api-contract';
import { invalidAssistantMessage } from '../shared/assistant-contract';
import type {
  SupportChatInput,
  SupportConversation,
  SupportHistory,
  supportRoutes,
} from './support-contract';
import {
  ASSISTANT_REQUEST_LEASE_MS,
  assistantDigest,
  assistantError,
  assistantRequestMismatch,
  assistantRequestPending,
  assistantTemporarilyLimited,
  assistantUnavailable,
} from '../shared/assistant-http';
import { AppError } from '../shared/errors';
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
import { logWarn } from '../shared/log';

function unavailableThread() {
  return assistantError(404, 'Conversa indisponível.', 'SUPPORT_THREAD_NOT_FOUND');
}

function threadChanged() {
  return assistantError(
    409,
    'A conversa mudou. Abra a conversa atual e tente novamente.',
    'SUPPORT_THREAD_CHANGED',
  );
}

function validThreadId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
}

async function requireConversationState(
  db: D1Database,
  userId: number,
  threadId: string,
  before?: number,
) {
  const state = await getSupportState(db, userId, threadId, before);
  if (!state) throw unavailableThread();
  return state;
}

export async function listSupportConversationsPage(
  db: D1Database,
  userId: number,
  cursor?: string,
): Promise<SupportHistory> {
  const before = cursor === undefined ? null : parseSupportCursor(cursor);
  if (cursor !== undefined && !before) throw assistantError(400, 'Página inválida.');
  return listSupportThreads(db, userId, before);
}

export async function getSupportConversationState(
  db: D1Database,
  userId: number,
  threadId?: string,
  cursor?: string,
): Promise<RouteReply<typeof supportRoutes.conversation>> {
  const before = cursor === undefined ? undefined : Number(cursor);
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) {
    throw assistantError(400, 'Página inválida.');
  }
  if (threadId === undefined && before === undefined) {
    return { threadId: null, messages: [], before: null };
  }
  if (!validThreadId(threadId)) throw unavailableThread();
  return requireConversationState(db, userId, threadId, before);
}

export async function sendSupportMessage(
  env: Env,
  userId: number,
  body: SupportChatInput,
): Promise<SupportConversation> {
  const { requestId, screen } = body;
  const requestedThread = body.threadId ?? null;
  const retrySaved = body.message === undefined && validThreadId(requestedThread);
  const message = body.message ?? '';
  if ((!retrySaved && !message) || (requestedThread !== null && !validThreadId(requestedThread))) {
    throw assistantError(400, invalidAssistantMessage);
  }

  const db = env.DB;
  const existing = await findSupportRequest(db, userId, requestId);
  if (retrySaved && !existing) throw unavailableThread();
  const safeMessage = redactAssistantText(message);
  const hash =
    retrySaved && existing
      ? existing.payload_hash
      : await assistantDigest(
          new TextEncoder().encode(JSON.stringify([requestedThread, safeMessage])),
        );
  if (existing && existing.payload_hash !== hash) throw assistantRequestMismatch();
  if (existing && requestedThread !== null && existing.thread_id !== requestedThread) {
    throw unavailableThread();
  }

  const now = Date.now();
  const threadId = existing?.thread_id ?? requestedThread ?? crypto.randomUUID();
  const thread = await getSupportThread(db, userId, threadId, now);
  const create = !existing && (requestedThread === null || body.newThread === true);
  if (create ? Boolean(thread) : !thread) throw unavailableThread();
  if (existing?.status === 'completed') return requireConversationState(db, userId, threadId);
  if (existing?.status === 'pending' && existing.lease_until > now) {
    throw assistantRequestPending();
  }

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
        if (current?.status === 'completed') return requireConversationState(db, userId, threadId);
        throw current?.status === 'pending' && current.lease_until > now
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
    if (error instanceof AppError) throw error;
    const reason = String(error);
    if (reason.includes('SUPPORT_RATE_LIMIT')) throw assistantTemporarilyLimited(60);
    if (reason.includes('SUPPORT_THREAD_CHANGED')) throw unavailableThread();
    if (reason.includes('SUPPORT_BUSY') || reason.includes('UNIQUE constraint failed')) {
      const current = await findSupportRequest(db, userId, requestId);
      if (current) {
        if (current.payload_hash !== hash) throw assistantRequestMismatch();
        if (current.status === 'completed')
          return requireConversationState(db, userId, current.thread_id);
        throw assistantRequestPending();
      }
      throw reason.includes('SUPPORT_BUSY') ? assistantTemporarilyLimited(3) : unavailableThread();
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
    if (completed) return await requireConversationState(db, userId, threadId);
  } catch (error) {
    await failSupportRequest(db, userId, requestId, lease);
    if (error instanceof AppError) throw error;
    logWarn('SUPPORT_ASSISTANT_UNAVAILABLE', { error, details: { user_id: userId } });
    throw assistantUnavailable(true);
  }
  await failSupportRequest(db, userId, requestId, lease);
  throw threadChanged();
}
