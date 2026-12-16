import {
  channelCapabilities,
  conversationRoutes,
  getChannelConversationSummary,
  getChannelSyncPayload,
  getConversationMessagesPayload,
  getConversationSyncPayload,
  isSupportedChannel,
  listConversationsPage,
  openWhatsAppConversation,
  searchChannelWhatsAppContacts,
  sendChannelConversationText,
  sendInstagramConversationMedia,
  sendInstagramConversationText,
  setConversationAiPauseState,
  updateConversationCustomerStatus,
  visibleConversationForTenant,
  type ChannelConversation,
  type ChannelConversationAccess,
  type ConversationServiceResult,
} from '../channels';
import { conversationCrmRoutes, conversionKey, recordConversion } from '../crm';
import type { ApiRoute, RouteReply } from '../shared/api-contract';
import { jsonResponse } from '../shared/http';
import type { Env, SupportedChannel } from '../shared/types';
import { patchConversationCrm } from './crm-routes';
import type { DispatchContext } from './dispatcher';
import { requireWorkspaceAuth } from './route-auth';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

function serviceResponse<R extends ApiRoute>(
  route: R,
  result: ConversationServiceResult<RouteReply<R>>,
): Response {
  return result.ok
    ? routeResponse(route, result.data, result.status ?? 200)
    : jsonResponse({ error: result.error }, result.status);
}

/** Resposta da conversa; sem dados, ela não existe ou não é deste negócio. */
const conversationResponse = <R extends ApiRoute>(route: R, data: RouteReply<R> | null) =>
  data ? routeResponse(route, data) : jsonResponse({ error: 'Conversa não encontrada.' }, 404);

export const conversationPath =
  /^\/api\/channels\/([a-z][a-z0-9_-]*)\/conversations(?:\/([^/]*).*)?$/;

export async function handleConversationRoutes({
  request,
  env,
  url,
  portal,
  ctx,
}: DispatchContext) {
  if (!conversationPath.test(url.pathname)) return null;
  const { tenant, access, user } = await requireWorkspaceAuth(request, env, portal);
  return handleChannelConversationApi(request, env, url, tenant.id, {
    actor: user,
    ...access.modules,
    ctx,
  });
}

export async function handleChannelConversationApi(
  request: Request,
  env: Env,
  url: URL,
  tenantId: string,
  access?: ChannelConversationAccess,
): Promise<Response> {
  const [, channel = '', id] = url.pathname.match(conversationPath) ?? [];
  if (!isSupportedChannel(channel)) return jsonResponse({ error: 'Canal indisponível.' }, 404);
  const unmatched = unmatchedRoute([conversationRoutes, conversationCrmRoutes], request, url);
  if (unmatched) return unmatched;

  if (matchRoute(conversationRoutes.list, request, url)) {
    const query = readRouteQuery(conversationRoutes.list, url);
    return serviceResponse(
      conversationRoutes.list,
      await listConversationsPage(env.DB, tenantId, channel, access?.tracking, {
        rawCursor: query.cursor,
        query: query.q ?? '',
        channelAccountId: query.channelAccountId,
      }),
    );
  }
  if (matchRoute(conversationRoutes.sync, request, url)) {
    const query = readRouteQuery(conversationRoutes.sync, url);
    return conversationResponse(
      conversationRoutes.sync,
      await getChannelSyncPayload(env.DB, tenantId, channel, {
        activeId: query.active_conversation_id || undefined,
        lastId: query.last_id,
        activeMsgId: query.active_msg_id,
        channelAccountId: query.channelAccountId,
      }),
    );
  }
  if (channelCapabilities(channel).supportsContactDirectory) {
    if (matchRoute(conversationRoutes.searchContacts, request, url)) {
      const { q = '' } = readRouteQuery(conversationRoutes.searchContacts, url);
      return routeResponse(
        conversationRoutes.searchContacts,
        await searchChannelWhatsAppContacts(env.DB, tenantId, q),
      );
    }
    if (matchRoute(conversationRoutes.openContact, request, url)) {
      const body = await readRouteBody(conversationRoutes.openContact, request);
      return serviceResponse(
        conversationRoutes.openContact,
        await openWhatsAppConversation(env.DB, tenantId, body),
      );
    }
  }
  const read = matchRoute(conversationRoutes.read, request, url);
  if (read)
    return conversationResponse(
      conversationRoutes.read,
      await getChannelConversationSummary(env.DB, tenantId, channel, read.id, access?.tracking),
    );

  const conversation = id
    ? await visibleConversationForTenant(env.DB, tenantId, channel, id)
    : null;
  if (!conversation) return jsonResponse({ error: 'Conversa não encontrada.' }, 404);
  return handleOpenConversation(request, env, url, { tenantId, channel, conversation, access });
}

interface OpenConversation {
  tenantId: string;
  channel: SupportedChannel;
  conversation: ChannelConversation;
  access?: ChannelConversationAccess;
}

/** Operações dentro de uma conversa que existe e é deste negócio. */
async function handleOpenConversation(
  request: Request,
  env: Env,
  url: URL,
  { tenantId, channel, conversation, access }: OpenConversation,
): Promise<Response> {
  const { id } = conversation;
  if (matchRoute(conversationRoutes.messages, request, url)) {
    const { before } = readRouteQuery(conversationRoutes.messages, url);
    return serviceResponse(
      conversationRoutes.messages,
      await getConversationMessagesPayload(env.DB, tenantId, channel, id, before, access),
    );
  }
  if (matchRoute(conversationRoutes.syncOne, request, url))
    return conversationResponse(
      conversationRoutes.syncOne,
      await getConversationSyncPayload(env.DB, tenantId, channel, conversation),
    );
  if (matchRoute(conversationRoutes.setCustomerStatus, request, url)) {
    const body = await readRouteBody(conversationRoutes.setCustomerStatus, request);
    return serviceResponse(
      conversationRoutes.setCustomerStatus,
      await updateConversationCustomerStatus(
        env.DB,
        tenantId,
        channel,
        id,
        body.returning_customer,
      ),
    );
  }
  if (matchRoute(conversationRoutes.pause, request, url)) {
    const { paused } = await readRouteBody(conversationRoutes.pause, request);
    return routeResponse(
      conversationRoutes.pause,
      await setConversationAiPauseState(env.DB, tenantId, channel, conversation, paused),
    );
  }
  if (matchRoute(conversationRoutes.send, request, url))
    return sendManualMessage(request, env, tenantId, channel, conversation);
  if (matchRoute(conversationCrmRoutes.recordConversion, request, url)) {
    if (!access || (!access.tracking && !access.crm)) {
      return jsonResponse(
        { error: 'Os módulos de CRM e tráfego estão desativados.', code: 'MODULE_DISABLED' },
        403,
      );
    }
    const body = await readRouteBody(conversationCrmRoutes.recordConversion, request);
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
    return routeResponse(
      conversationCrmRoutes.recordConversion,
      { conversion },
      created ? 201 : 200,
    );
  }
  if (!access) return jsonResponse({ error: 'Operação não encontrada.' }, 404);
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

async function sendManualMessage(
  request: Request,
  env: Env,
  tenantId: string,
  channel: SupportedChannel,
  conversation: ChannelConversation,
) {
  const route = conversationRoutes.send;
  const readText = async () => (await readRouteBody(route, request)).text;
  if (channel !== 'instagram')
    return serviceResponse(
      route,
      await sendChannelConversationText(env, tenantId, channel, conversation.id, await readText()),
    );
  const contentType = request.headers.get('content-type') || '';
  return serviceResponse(
    route,
    contentType.startsWith('multipart/form-data;')
      ? await sendInstagramConversationMedia(env, tenantId, conversation, contentType, request.body)
      : await sendInstagramConversationText(env, tenantId, conversation, readText),
  );
}
