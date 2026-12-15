// Ligar e desligar integrações (Mercado Pago, Google Agenda) e as duas pernas do login OAuth.
import {
  authenticateAccount,
  isSuperAdminAuthorized,
  mainPortalOrigin,
  type RequestPortalContext,
} from '../account';
import {
  disconnectIntegration,
  finishIntegrationConnect,
  listWorkspaceIntegrations,
  saveMercadoPagoSettings,
  startIntegrationConnect,
} from '../app/integrations/integrations-connect';
import { requireSession } from '../app/workspace/workspace-session';
import {
  configuredOAuthAdapter,
  integrationConnectBody,
  integrationDisconnectBody,
  integrationRuntime,
  isOAuthIntegrationProvider,
  mercadoPagoSettingsBody,
  receiveIntegrationOAuthCallback,
} from '../integrations';
import { htmlResponse, jsonResponse, readJsonBody, SECURITY_HEADERS } from '../shared/http';
import type { Env } from '../shared/types';
import { integrationConnectErrorHtml } from '../views/integration-result';

const LIST_PATH = '/api/integrations';
const API_PATH = /^\/api\/integrations\/([a-z_]+)\/(connect|disconnect|settings)$/;
const PAGE_PATH = /^\/integrations\/([a-z_]+)\/(callback|finish)$/;
const MAX_BODY_BYTES = 4096;

export function isIntegrationsUrl(url: URL): boolean {
  return url.pathname === LIST_PATH || API_PATH.test(url.pathname) || PAGE_PATH.test(url.pathname);
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      ...SECURITY_HEADERS,
      location,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}

const connectError = () => htmlResponse(integrationConnectErrorHtml(), 400);
const unavailable = () =>
  jsonResponse(
    { error: 'Essa conexão ainda não está disponível.', code: 'INTEGRATION_UNAVAILABLE' },
    404,
  );

async function handleApi(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext | undefined,
  provider: string,
  action: string,
): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  if (!isOAuthIntegrationProvider(provider)) return unavailable();
  const workspace = await requireSession(request, env, portal);
  const adapter = configuredOAuthAdapter(env, provider);
  const runtime = integrationRuntime(env);
  if (action === 'settings') {
    if (provider !== 'mercadopago' || !adapter) return unavailable();
    const body = await readJsonBody(request, mercadoPagoSettingsBody, MAX_BODY_BYTES);
    await saveMercadoPagoSettings(env.DB, workspace, body, runtime.now());
    return jsonResponse({ ok: true }, 200, { 'cache-control': 'no-store' });
  }
  if (action === 'disconnect') {
    const body = await readJsonBody(request, integrationDisconnectBody, MAX_BODY_BYTES);
    await disconnectIntegration(runtime, adapter, provider, {
      workspace,
      userId: workspace.user.id,
      personId: body.person_id ?? null,
    });
    return jsonResponse({ ok: true }, 200, { 'cache-control': 'no-store' });
  }
  if (!adapter) return unavailable();
  const body = await readJsonBody(request, integrationConnectBody, MAX_BODY_BYTES);
  const loginUrl = await startIntegrationConnect(runtime, adapter, {
    workspace,
    userId: workspace.user.id,
    personId: body.person_id ?? null,
    mainOrigin: mainPortalOrigin(url, env),
    finishOrigin: url.origin,
    returnTo: body.return_to ?? '/',
  });
  return jsonResponse({ url: loginUrl }, 200, { 'cache-control': 'no-store' });
}

async function handlePage(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext | undefined,
  provider: string,
  action: string,
): Promise<Response> {
  if (request.method !== 'GET') return jsonResponse({ error: 'Método não permitido.' }, 405);
  if (!isOAuthIntegrationProvider(provider)) return connectError();
  const runtime = integrationRuntime(env);
  const state = url.searchParams.get('state') ?? '';
  if (action === 'callback') {
    // O serviço só volta para o endereço fixo no domínio principal.
    const adapter = configuredOAuthAdapter(env, provider);
    if (portal?.kind !== 'main' || !adapter) return connectError();
    const outcome = await receiveIntegrationOAuthCallback(runtime, adapter, {
      mainOrigin: url.origin,
      state,
      code: url.searchParams.get('code'),
      error: url.searchParams.get('error'),
    });
    return outcome.kind === 'redirect' ? redirect(outcome.url) : connectError();
  }
  const account = await authenticateAccount(request, env, portal);
  if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) return connectError();
  const back = await finishIntegrationConnect(runtime, provider, {
    state,
    userId: account.user.id,
    portal: account.portal,
  });
  return back ? redirect(back) : connectError();
}

export async function handleIntegrationsRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  if (url.pathname === LIST_PATH) {
    if (request.method !== 'GET') return jsonResponse({ error: 'Método não permitido.' }, 405);
    const workspace = await requireSession(request, env, portal);
    return jsonResponse(
      {
        integrations: await listWorkspaceIntegrations(env.DB, env, workspace.tenant.id),
      },
      200,
      { 'cache-control': 'no-store' },
    );
  }
  const api = url.pathname.match(API_PATH);
  if (api) return handleApi(request, env, url, portal, api[1]!, api[2]!);
  const page = url.pathname.match(PAGE_PATH);
  if (page) return handlePage(request, env, url, portal, page[1]!, page[2]!);
  return null;
}
