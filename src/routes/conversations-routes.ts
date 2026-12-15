import { channelCapabilities } from '../channels';
import type { DispatchContext } from './dispatcher';
import { requireWorkspaceAuth } from './route-auth';
import {
  visibleConversationForTenant,
  customerStatusBody,
  getChannelConversationSummary,
  getChannelSyncPayload,
  getConversationMessagesPayload,
  getConversationSyncPayload,
  isSupportedChannel,
  listConversationsPage,
  openWhatsAppConversation,
  openWhatsAppConversationBody,
  pauseConversationBody,
  searchChannelWhatsAppContacts,
  sendChannelConversationText,
  sendConversationMessageBody,
  sendInstagramConversationMedia,
  sendInstagramConversationText,
  setConversationAiPauseState,
  updateConversationCustomerStatus,
  type ChannelConversationAccess,
  type ConversationServiceResult,
} from '../channels';
import { conversionBody, conversionKey, recordConversion } from '../crm';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';
import { patchConversationCrm } from './crm-routes';

const conversationBodyLimit = 32 * 1024;
const sendMessageBodyLimit = 64 * 1024;

function serviceResponse<T>(result: ConversationServiceResult<T>): Response {
  return result.ok
    ? jsonResponse(result.data, result.status ?? 200)
    : jsonResponse({ error: result.error }, result.status);
}

function parseAccountIdParam(raw: string | null): number | undefined {
  if (!raw) return undefined;
  if (!/^\d+$/.test(raw)) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export const conversationPath = /^\/api\/channels\/([a-z][a-z0-9_-]*)\/conversations(?:\/(.*))?$/;
export async function handleConversationRoutes({
  request,
  env,
  url,
  portal,
  ctx,
}: DispatchContext) {
  const match = url.pathname.match(conversationPath);
  if (!match?.[1]) return null;
  const { tenant, access, user } = await requireWorkspaceAuth(request, env, portal);
  return handleChannelConversationApi(
    request,
    env,
    tenant.id,
    match[1],
    match[2]?.split('/').filter(Boolean) ?? [],
    { actor: user, ...access.modules, ctx },
  );
}
export async function handleChannelConversationApi(
  request: Request,
  env: Env,
  tenantId: string,
  channel: string,
  path: string[],
  access?: ChannelConversationAccess,
): Promise<Response> {
  if (!isSupportedChannel(channel)) return jsonResponse({ error: 'Canal indisponível.' }, 404);
  const method = request.method;
  const id = path[0];

  if (id === 'sync' && method === 'GET') {
    const params = new URL(request.url).searchParams;
    const payload = await getChannelSyncPayload(env.DB, tenantId, channel, {
      activeId: params.get('active_conversation_id') || undefined,
      lastId: params.get('last_id'),
      activeMsgId: params.get('active_msg_id'),
      channelAccountId: parseAccountIdParam(params.get('channelAccountId')),
    });
    return payload
      ? jsonResponse(payload)
      : jsonResponse({ error: 'Conversa não encontrada.' }, 404);
  }

  if (
    channelCapabilities(channel).supportsContactDirectory &&
    id === 'contacts' &&
    path.length === 1
  ) {
    if (method === 'GET') {
      const query = new URL(request.url).searchParams.get('q') ?? '';
      return jsonResponse(await searchChannelWhatsAppContacts(env.DB, tenantId, query));
    }
    if (method === 'POST') {
      const body = await readJsonBody(request, openWhatsAppConversationBody, conversationBodyLimit);
      return serviceResponse(await openWhatsAppConversation(env.DB, tenantId, body));
    }
  }

  if (!id && method === 'GET') {
    const params = new URL(request.url).searchParams;
    return serviceResponse(
      await listConversationsPage(env.DB, tenantId, channel, access?.tracking, {
        rawCursor: params.get('cursor'),
        query: params.get('q') ?? '',
        channelAccountId: parseAccountIdParam(params.get('channelAccountId')),
      }),
    );
  }
  if (id && method === 'GET' && path.length === 1) {
    const summary = await getChannelConversationSummary(
      env.DB,
      tenantId,
      channel,
      id,
      access?.tracking,
    );
    return summary
      ? jsonResponse(summary)
      : jsonResponse({ error: 'Conversa não encontrada.' }, 404);
  }
  if (!id) return jsonResponse({ error: 'Conversa obrigatória.' }, 400);

  const conversation = await visibleConversationForTenant(env.DB, tenantId, channel, id);
  if (!conversation) return jsonResponse({ error: 'Conversa não encontrada.' }, 404);

  if (method === 'GET' && path[1] === 'messages') {
    const rawBefore = new URL(request.url).searchParams.get('before');
    return serviceResponse(
      await getConversationMessagesPayload(env.DB, tenantId, channel, id, rawBefore, access),
    );
  }
  if (method === 'PATCH' && path[1] === 'crm' && path.length === 2 && access) {
    return patchConversationCrm(
      request,
      env,
      tenantId,
      id,
      channel,
      access.actor,
      access,
      access.ctx,
    );
  }
  if (method === 'POST' && path[1] === 'conversion' && path.length === 2) {
    if (!access || (!access.tracking && !access.crm)) {
      return jsonResponse(
        { error: 'Os módulos de CRM e tráfego estão desativados.', code: 'MODULE_DISABLED' },
        403,
      );
    }
    const body = await readJsonBody(request, conversionBody, conversationBodyLimit);
    const { conversion, created } = await recordConversion(
      env,
      tenantId,
      channel,
      id,
      access.actor,
      body,
      conversionKey(request),
      access.ctx,
    );
    return jsonResponse({ conversion }, created ? 201 : 200);
  }
  if (method === 'GET' && path[1] === 'sync') {
    return jsonResponse(await getConversationSyncPayload(env.DB, tenantId, channel, conversation));
  }
  if (method === 'PATCH' && path[1] === 'customer-status' && path.length === 2) {
    const body = await readJsonBody(request, customerStatusBody, conversationBodyLimit);
    return serviceResponse(
      await updateConversationCustomerStatus(
        env.DB,
        tenantId,
        channel,
        id,
        body.returning_customer,
      ),
    );
  }
  if (method === 'POST' && path[1] === 'pause') {
    const body = await readJsonBody(request, pauseConversationBody, conversationBodyLimit);
    return jsonResponse(
      await setConversationAiPauseState(env.DB, tenantId, channel, conversation, body.paused),
    );
  }
  if (method === 'POST' && path[1] === 'send') {
    if (channel === 'instagram') {
      const contentType = request.headers.get('content-type') || '';
      const result = contentType.startsWith('multipart/form-data;')
        ? await sendInstagramConversationMedia(
            env,
            tenantId,
            conversation,
            contentType,
            request.body,
          )
        : await sendInstagramConversationText(
            env,
            tenantId,
            conversation,
            async () =>
              (await readJsonBody(request, sendConversationMessageBody, sendMessageBodyLimit)).text,
          );
      return serviceResponse(result);
    }
    const body = await readJsonBody(request, sendConversationMessageBody, sendMessageBodyLimit);
    return serviceResponse(
      await sendChannelConversationText(env, tenantId, channel, id, body.text),
    );
  }

  return jsonResponse({ error: 'Operação não encontrada.' }, 404);
}
