import {
  getTrackingState,
  getWorkspaceWebhook,
  listPublicWorkspaceWebhooks,
  patchTrackingConfig,
  removeWorkspaceWebhook,
  saveWorkspaceWebhook,
  sendCapiTest,
  sendWebhookTest,
  trackingRoutes,
  webhookRoutes,
} from '../crm';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import { logError } from '../shared/log';
import type { DispatchContext } from './dispatcher';
import {
  assertModuleEnabled,
  requireWorkspaceManager,
  type WorkspaceRouteContext,
} from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

export async function handleTrackingRoutes(context: DispatchContext) {
  const { request, env, url, portal } = context;
  const unmatched = unmatchedRoute([trackingRoutes, webhookRoutes], request, url);
  if (unmatched) return unmatched;
  const { tenant, access } = await requireWorkspaceManager(request, env, portal);
  const isTracking = Object.values(trackingRoutes).some((route) => matchRoute(route, request, url));
  if (isTracking)
    assertModuleEnabled(access.modules.tracking, 'O módulo de tráfego está desativado.');

  try {
    return await (isTracking ? handleTracking : handleWebhooks)(context, tenant);
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (String(error).includes('WORKSPACE_WEBHOOK_LIMIT')) {
      return jsonResponse({ error: 'O negócio já possui cinco webhooks.' }, 409);
    }
    logError('TRACKING_API_FAILED', { tenant_id: tenant.id, error });
    return jsonResponse({ error: 'Não foi possível concluir a operação.' }, 500);
  }
}

type Tenant = WorkspaceRouteContext['tenant'];

async function handleTracking({ request, env, url }: DispatchContext, tenant: Tenant) {
  if (matchRoute(trackingRoutes.update, request, url)) {
    const body = await readRouteBody(trackingRoutes.update, request);
    return routeResponse(trackingRoutes.update, await patchTrackingConfig(env, tenant, body));
  }
  if (matchRoute(trackingRoutes.capiTest, request, url)) {
    const body = await readRouteBody(trackingRoutes.capiTest, request);
    return routeResponse(trackingRoutes.capiTest, await sendCapiTest(env, tenant, body));
  }
  return routeResponse(trackingRoutes.read, await getTrackingState(env, tenant));
}

async function handleWebhooks({ request, env, url }: DispatchContext, tenant: Tenant) {
  if (matchRoute(webhookRoutes.list, request, url))
    return routeResponse(webhookRoutes.list, await listPublicWorkspaceWebhooks(env.DB, tenant.id));
  if (matchRoute(webhookRoutes.create, request, url)) {
    const body = await readRouteBody(webhookRoutes.create, request);
    return routeResponse(
      webhookRoutes.create,
      await saveWorkspaceWebhook(env, tenant.id, body),
      201,
    );
  }
  const updating = matchRoute(webhookRoutes.update, request, url);
  const removing = matchRoute(webhookRoutes.remove, request, url);
  const id = (updating ?? removing ?? matchRoute(webhookRoutes.test, request, url))?.id ?? '';
  const webhook = await getWorkspaceWebhook(env.DB, tenant.id, id);
  if (!webhook) return jsonResponse({ error: 'Webhook não encontrado.' }, 404);
  if (updating) {
    const body = await readRouteBody(webhookRoutes.update, request);
    return routeResponse(
      webhookRoutes.update,
      await saveWorkspaceWebhook(env, tenant.id, body, webhook),
    );
  }
  return removing
    ? routeResponse(webhookRoutes.remove, await removeWorkspaceWebhook(env.DB, tenant.id, id))
    : routeResponse(webhookRoutes.test, await sendWebhookTest(env, tenant.id, id));
}
