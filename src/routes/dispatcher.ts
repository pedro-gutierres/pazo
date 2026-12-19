import { channelCapabilities } from '../channels';
// Dispatcher declarativo de rotas HTTP: isola portais (main vs team), aplica CSRF
// centralmente nas mutações /api/* e repassa o contexto de portal já resolvido a todos os handlers.
import { resolvePortalHost, type RequestPortalContext } from '../account';
import { AppError } from '../shared/errors';
import { htmlResponse, jsonResponse, SECURITY_HEADERS } from '../shared/http';
import { noticePage } from '../shared/notice-page';
import type { Env } from '../shared/types';
import { teamNotFoundHtml } from '../views/team-auth';
import { handleAdminRoutes, handleAuthRoutes, handleRegistrationRoutes } from './account-routes';
import { handleBillingRoutes } from './billing-routes';
import { conversationPath, handleConversationRoutes } from './conversations-routes';
import { workspaceCrmRoutes } from './crm-routes';
import { handleOnboardingRoutes } from './onboarding-routes';
import { handleAttendanceSimulationRoute } from './simulation-routes';
import { handleSupportRoutes } from './support-routes';
import { handleTrackingRoutes } from './tracking-routes';
import { handleAttendanceProfilesRoutes } from './attendance-profiles-routes';
import { handleAttendanceSelectionRoutes } from './attendance-selection-routes';
import { handleAgendaRoutes } from './agenda-routes';
import { handleCatalogRoutes } from './catalog-routes';
import { handleConfigRoutes } from './config-routes';
import { handleConnectionsRoutes } from './connections-routes';
import { enforceCsrfProtection } from './csrf';
import { handleInstagramConnect } from './instagram-connect-routes';
import { handleInstagramMedia, handleInstagramWebhook } from './instagram-webhook-routes';
import { handleIntegrationsRoutes, isIntegrationsUrl } from './integrations-routes';
import { handleMercadoPagoWebhook } from './integrations-webhook-routes';
import { handleMediaRoutes } from './media-routes';
import { handleOrdersRoutes } from './orders-routes';
import { handleOwnerQuestionsRoutes } from './owner-questions-routes';
import { handleQuotesRoutes } from './quotes-routes';
import { handleOverviewRoutes } from './overview-routes';
import { handleMainOnlyPageRoutes, handlePageRoutes } from './pages-routes';
import { handlePaymentsRoutes } from './payments-routes';
import { handleProfileRoutes } from './profile-routes';
import { handleRuleRoutes } from './rules-routes';
import { handleStripeWebhookRoute } from './stripe-webhook-routes';
import { handleTeamRoutes } from './team-routes';
import { handleWhatsAppConnectRoutes, isWhatsAppConnectPath } from './whatsapp-connect-routes';
import { handleWhatsAppWebhook } from './whatsapp-webhook-routes';
import { handleWorkspaceRoutes } from './workspace-routes';

export type PortalPolicy = 'main' | 'main_and_team';
export type ResolvedActivePortal = Exclude<RequestPortalContext, { kind: 'unknown_subdomain' }>;

export interface DispatchContext {
  request: Request;
  env: Env;
  url: URL;
  isSecure: boolean;
  portal: ResolvedActivePortal;
  ctx?: ExecutionContext;
}

export interface RouteGroup {
  name: string;
  portals: PortalPolicy;
  matches: (url: URL, method: string) => boolean;
  handle: (context: DispatchContext) => Promise<Response | null>;
}

const isPathOrPrefix = (pathname: string, base: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

const prefix = (base: string) => (url: URL) => isPathOrPrefix(url.pathname, base);
const exact =
  (...paths: string[]) =>
  (url: URL) =>
    paths.includes(url.pathname);
const MAIN_ONLY_PAGES = new Set(['/admin', '/cadastro', '/register', '/checkout']);

const route = (
  name: string,
  portals: PortalPolicy,
  matches: RouteGroup['matches'],
  handle: RouteGroup['handle'],
): RouteGroup => ({ name, portals, matches, handle });

export const ROUTE_TABLE: readonly RouteGroup[] = [
  route('admin_main_only', 'main', prefix('/api/admin'), (c) =>
    handleAdminRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('register_main_only', 'main', prefix('/api/auth/register'), (c) =>
    handleRegistrationRoutes(c.request, c.env, c.url, c.isSecure),
  ),
  route(
    'pages_main_only',
    'main',
    (url) => MAIN_ONLY_PAGES.has(url.pathname),
    (c) => handleMainOnlyPageRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('instagram_connect', 'main_and_team', prefix('/api/channels/instagram'), (c) =>
    handleInstagramConnect(c.request, c.env, c.url, c.portal),
  ),
  route('integrations', 'main_and_team', isIntegrationsUrl, (c) =>
    handleIntegrationsRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('team', 'main_and_team', prefix('/api/team'), (c) =>
    handleTeamRoutes(c.request, c.env, c.url, c.isSecure, c.portal),
  ),
  route('overview', 'main_and_team', prefix('/api/overview'), (c) =>
    handleOverviewRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('support', 'main_and_team', prefix('/api/support'), (c) =>
    handleSupportRoutes(c.request, c.env, c.url, c.ctx, c.portal),
  ),
  route('billing', 'main_and_team', prefix('/api/billing'), handleBillingRoutes),
  route(
    'simulation',
    'main_and_team',
    exact('/api/attendance/simulation'),
    handleAttendanceSimulationRoute,
  ),
  route('onboarding', 'main_and_team', prefix('/api/onboarding'), handleOnboardingRoutes),
  route(
    'conversations',
    'main_and_team',
    (url) => conversationPath.test(url.pathname),
    handleConversationRoutes,
  ),
  route(
    'crm',
    'main_and_team',
    (url) =>
      isPathOrPrefix(url.pathname, '/api/workspace/crm') ||
      isPathOrPrefix(url.pathname, '/api/workspace/followup'),
    workspaceCrmRoutes,
  ),
  route(
    'tracking',
    'main_and_team',
    (url) =>
      isPathOrPrefix(url.pathname, '/api/workspace/tracking') ||
      isPathOrPrefix(url.pathname, '/api/workspace/webhooks'),
    handleTrackingRoutes,
  ),
  route(
    'workspaces',
    'main_and_team',
    exact(
      '/api/workspaces',
      '/api/workspace/grow',
      '/api/workspace/home',
      '/api/workspace/setup',
      '/api/workspace/setup/start',
      '/api/workspace/settings',
      '/api/workspace/operational',
    ),
    (c) => handleWorkspaceRoutes(c.request, c.env, c.url, c.portal),
  ),
  route(
    'pages',
    'main_and_team',
    (url) => !url.pathname.startsWith('/api/') && !MAIN_ONLY_PAGES.has(url.pathname),
    (c) => handlePageRoutes(c.request, c.env, c.url, c.isSecure, c.portal),
  ),
  route(
    'account',
    'main_and_team',
    (url) =>
      isPathOrPrefix(url.pathname, '/api/auth') &&
      !isPathOrPrefix(url.pathname, '/api/auth/register'),
    (c) => handleAuthRoutes(c.request, c.env, c.url, c.isSecure, c.portal),
  ),
  route(
    'profile',
    'main_and_team',
    exact(
      '/api/business/profile',
      '/api/account/name',
      '/api/account/email',
      '/api/account/email/code',
      '/api/account/password',
    ),
    (c) => handleProfileRoutes(c.request, c.env, c.url, c.isSecure, c.portal),
  ),
  route(
    'whatsapp_connect',
    'main_and_team',
    (url) => isWhatsAppConnectPath(url.pathname),
    (c) => handleWhatsAppConnectRoutes(c.request, c.env, c.url, c.portal, c.ctx),
  ),
  route(
    'agenda',
    'main_and_team',
    (url) =>
      url.pathname === '/api/professionals' ||
      isPathOrPrefix(url.pathname, '/api/appointments') ||
      isPathOrPrefix(url.pathname, '/api/agenda'),
    (c) => handleAgendaRoutes(c.request, c.env, c.url, c.ctx, c.portal),
  ),
  route('attendance_selection', 'main_and_team', prefix('/api/attendance/selection'), (c) =>
    handleAttendanceSelectionRoutes(c.request, c.env, c.portal, c.url),
  ),
  route(
    'attendance_profiles',
    'main_and_team',
    (url) =>
      isPathOrPrefix(url.pathname, '/api/attendance/profiles') ||
      isPathOrPrefix(url.pathname, '/api/attendance/bindings') ||
      exact('/api/attendance/impact')(url),
    (c) => handleAttendanceProfilesRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('connections', 'main_and_team', exact('/api/connections'), (c) =>
    handleConnectionsRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('payments', 'main_and_team', prefix('/api/payments'), (c) =>
    handlePaymentsRoutes(c.request, c.env, c.url, c.portal, c.ctx),
  ),
  route('orders', 'main_and_team', prefix('/api/orders'), (c) =>
    handleOrdersRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('owner_questions', 'main_and_team', prefix('/api/owner-questions'), (c) =>
    handleOwnerQuestionsRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('quotes', 'main_and_team', prefix('/api/quotes'), (c) =>
    handleQuotesRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('catalog', 'main_and_team', prefix('/api/catalog'), (c) =>
    handleCatalogRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('rules', 'main_and_team', prefix('/api/rules'), (c) =>
    handleRuleRoutes(c.request, c.env, c.url, c.portal),
  ),
  route(
    'config',
    'main_and_team',
    (url) =>
      exact('/api/attendance/settings', '/api/business/config')(url) ||
      /^\/api\/channels\/[a-z][a-z0-9_-]*\/config$/.test(url.pathname),
    (c) => handleConfigRoutes(c.request, c.env, c.url, c.portal),
  ),
  route('media', 'main_and_team', exact('/api/time', '/api/media'), (c) =>
    handleMediaRoutes(c.request, c.env, c.url, c.portal),
  ),
];

export async function dispatchRequest(
  request: Request,
  env: Env,
  ctx?: ExecutionContext,
): Promise<Response> {
  try {
    return await routeRequest(request, env, ctx);
  } catch (error) {
    if (error instanceof AppError) {
      const payload = error.extra
        ? { ...error.extra, error: error.message, code: error.code }
        : { error: error.message, code: error.code };
      return jsonResponse(payload, error.status, error.headers);
    }
    throw error;
  }
}

function portalNotFoundResponse(url: URL, portalKind: 'main' | 'team'): Response {
  if (url.pathname.startsWith('/api/')) {
    return jsonResponse({ error: 'Rota indisponível neste portal.' }, 404);
  }
  if (portalKind === 'team') {
    return htmlResponse(noticePage({ title: 'Página não encontrada' }), 404);
  }
  return new Response('not found', { status: 404, headers: SECURITY_HEADERS });
}

async function routeRequest(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';
  const asset = url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/');
  if (env.ASSETS && (request.method === 'GET' || request.method === 'HEAD') && asset)
    return env.ASSETS.fetch(request);
  if (url.pathname === '/api/webhooks/stripe') return handleStripeWebhookRoute(request, env, ctx);
  const webhook =
    (await handleMercadoPagoWebhook(request, env, url, ctx)) ??
    (await handleInstagramWebhook(request, env, url)) ??
    (await handleInstagramMedia(request, env, url));
  if (webhook) return webhook;
  const portal = await resolvePortalHost(url, env.DB, env);
  if (portal.kind === 'unknown_subdomain') {
    if (url.pathname.startsWith('/api/')) {
      return jsonResponse(
        { error: 'Este endereço não é de nenhuma equipe.', code: 'TEAM_NOT_FOUND' },
        404,
      );
    }
    return htmlResponse(teamNotFoundHtml(portal.slug, portal.baseDomain), 404);
  }
  if (channelCapabilities('whatsapp').webhookPaths.includes(url.pathname.replace(/\/+$/, ''))) {
    if (portal.kind !== 'main') return portalNotFoundResponse(url, portal.kind);
    return handleWhatsAppWebhook(request, env, url);
  }
  const csrfRejection = enforceCsrfProtection(request, url);
  if (csrfRejection) return csrfRejection;
  const context: DispatchContext = { request, env, url, isSecure, portal, ctx };
  for (const entry of ROUTE_TABLE) {
    if (!entry.matches(url, request.method)) continue;
    if (entry.portals === 'main' && portal.kind !== 'main') {
      return portalNotFoundResponse(url, portal.kind);
    }
    const response = await entry.handle(context);
    if (response) return response;
  }
  return portalNotFoundResponse(url, portal.kind);
}
