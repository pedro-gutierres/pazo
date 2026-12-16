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
  integrationRoutes,
  integrationRuntime,
  isOAuthIntegrationProvider,
  receiveIntegrationOAuthCallback,
} from '../integrations';
import { htmlResponse, jsonResponse, SECURITY_HEADERS } from '../shared/http';
import type { Env } from '../shared/types';
import { integrationConnectErrorHtml } from '../views/integration-result';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

const noStore = { 'cache-control': 'no-store' };
const PAGE_PATH = /^\/integrations\/([a-z_]+)\/(callback|finish)$/;

const isApiUrl = ({ pathname }: URL) =>
  pathname === integrationRoutes.list.path ||
  pathname.startsWith(integrationRoutes.list.path + '/');

export function isIntegrationsUrl(url: URL): boolean {
  return isApiUrl(url) || PAGE_PATH.test(url.pathname);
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
  portal?: RequestPortalContext,
): Promise<Response> {
  const unmatched = unmatchedRoute(integrationRoutes, request, url);
  if (unmatched) return unmatched;
  const runtime = integrationRuntime(env);
  if (matchRoute(integrationRoutes.list, request, url)) {
    const { tenant } = await requireSession(request, env, portal);
    const integrations = await listWorkspaceIntegrations(env.DB, env, tenant.id);
    return routeResponse(integrationRoutes.list, { integrations }, 200, noStore);
  }
  const settings = matchRoute(integrationRoutes.saveSettings, request, url);
  const disconnect = matchRoute(integrationRoutes.disconnect, request, url);
  const provider = (settings ?? disconnect ?? matchRoute(integrationRoutes.connect, request, url))
    ?.provider;
  if (!isOAuthIntegrationProvider(provider)) return unavailable();
  const workspace = await requireSession(request, env, portal);
  const adapter = configuredOAuthAdapter(env, provider);
  if (settings) {
    if (provider !== 'mercadopago' || !adapter) return unavailable();
    const body = await readRouteBody(integrationRoutes.saveSettings, request);
    await saveMercadoPagoSettings(env.DB, workspace, body, runtime.now());
    return routeResponse(integrationRoutes.saveSettings, { ok: true }, 200, noStore);
  }
  if (disconnect) {
    const body = await readRouteBody(integrationRoutes.disconnect, request);
    await disconnectIntegration(runtime, adapter, provider, {
      workspace,
      userId: workspace.user.id,
      personId: body.person_id ?? null,
    });
    return routeResponse(integrationRoutes.disconnect, { ok: true }, 200, noStore);
  }
  if (!adapter) return unavailable();
  const body = await readRouteBody(integrationRoutes.connect, request);
  const loginUrl = await startIntegrationConnect(runtime, adapter, {
    workspace,
    userId: workspace.user.id,
    personId: body.person_id ?? null,
    mainOrigin: mainPortalOrigin(url, env),
    finishOrigin: url.origin,
    returnTo: body.return_to ?? '/',
  });
  return routeResponse(integrationRoutes.connect, { url: loginUrl }, 200, noStore);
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
  if (isApiUrl(url)) return handleApi(request, env, url, portal);
  const page = url.pathname.match(PAGE_PATH);
  if (page) return handlePage(request, env, url, portal, page[1]!, page[2]!);
  return null;
}
