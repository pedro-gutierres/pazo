import { parseWorkspaceModules } from '../account';
import {
  capiTestBody,
  getTrackingState,
  getWorkspaceWebhook,
  listPublicWorkspaceWebhooks,
  patchTrackingConfig,
  removeWorkspaceWebhook,
  saveWorkspaceWebhook,
  sendCapiTest,
  sendWebhookTest,
  trackingConfigPatchBody,
  workspaceWebhookBody,
} from '../crm';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import { logError } from '../shared/log';
import type { Env, Tenant } from '../shared/types';

const trackingBodyLimit = 64 * 1024;

function disabled() {
  return jsonResponse(
    { error: 'O módulo de tráfego está desativado.', code: 'MODULE_DISABLED' },
    403,
  );
}

export async function handleTrackingRoutes(
  request: Request,
  env: Env,
  pathname: string,
  tenant: Tenant,
) {
  const method = request.method;
  const webhookRoute = pathname.match(/^\/api\/workspace\/webhooks(?:\/([\w-]+)(\/test)?)?$/);
  const configRoute = pathname === '/api/workspace/tracking';
  const capiTest = pathname === '/api/workspace/tracking/capi-test';
  if (!configRoute && !capiTest && !webhookRoute) return null;
  if (!webhookRoute && !parseWorkspaceModules(tenant).tracking) return disabled();

  try {
    if (configRoute && method === 'GET') {
      return jsonResponse(await getTrackingState(env.DB, tenant.id));
    }
    if (configRoute && method === 'PATCH') {
      const body = await readJsonBody(request, trackingConfigPatchBody, trackingBodyLimit);
      return jsonResponse(await patchTrackingConfig(env, tenant.id, body));
    }
    if (capiTest && method === 'POST') {
      const body = await readJsonBody(request, capiTestBody, trackingBodyLimit);
      const result = await sendCapiTest(env, tenant, body);
      return jsonResponse(result.body, result.status);
    }
    if (webhookRoute && !webhookRoute[1] && method === 'GET') {
      return jsonResponse(await listPublicWorkspaceWebhooks(env.DB, tenant.id));
    }
    if (webhookRoute && !webhookRoute[1] && method === 'POST') {
      const body = await readJsonBody(request, workspaceWebhookBody, trackingBodyLimit);
      const result = await saveWorkspaceWebhook(env, tenant.id, body);
      return jsonResponse(result.body, result.status);
    }
    if (webhookRoute?.[1]) {
      const id = webhookRoute[1];
      const webhook = await getWorkspaceWebhook(env.DB, tenant.id, id);
      if (!webhook) return jsonResponse({ error: 'Webhook não encontrado.' }, 404);
      if (!webhookRoute[2] && method === 'PATCH') {
        const body = await readJsonBody(request, workspaceWebhookBody, trackingBodyLimit);
        const result = await saveWorkspaceWebhook(env, tenant.id, body, webhook);
        return jsonResponse(result.body, result.status);
      }
      if (!webhookRoute[2] && method === 'DELETE') {
        return jsonResponse(await removeWorkspaceWebhook(env.DB, tenant.id, id));
      }
      if (webhookRoute[2] && method === 'POST') {
        const result = await sendWebhookTest(env, tenant.id, id);
        return jsonResponse(result.body, result.status);
      }
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (String(error).includes('WORKSPACE_WEBHOOK_LIMIT')) {
      return jsonResponse({ error: 'O negócio já possui cinco webhooks.' }, 409);
    }
    if (String(error).includes('tracking_capi_credentials')) {
      return jsonResponse({ error: 'Informe o Dataset ID e o token para ativar a CAPI.' }, 400);
    }
    logError('TRACKING_API_FAILED', { tenant_id: tenant.id, error });
    return jsonResponse({ error: 'Não foi possível concluir a operação.' }, 500);
  }
}
