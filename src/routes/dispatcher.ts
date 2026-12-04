// Dispatcher declarativo de rotas HTTP: isola portais (main vs team), aplica CSRF
// centralmente nas mutações /api/* e repassa o contexto de portal já resolvido a todos os handlers.
import { preflightApi } from '../account/api-access';
import { enforceCsrfProtection } from '../account/csrf';
import { resolvePortalHost, type RequestPortalContext } from '../account/portal-host';
import { handleWorkspaceRoutes } from '../account/workspace';
import { stripeWebhook } from '../billing';
import { serveInstagramMedia } from '../channels';
import { AppError } from '../shared/errors';
import { htmlResponse, jsonResponse, SECURITY_HEADERS } from '../shared/http';
import type { Env } from '../shared/types';
import { teamNotFoundHtml } from '../views/team-auth';
import { handleAccountRoutes } from './account';
import { handleAgendaRoutes } from './agenda';
import { handleCatalogRoutes } from './catalog';
import { handleProfileRoutes } from './profile';
import { handleConfigRoutes } from './config';
import { handleInstagramConnect } from './instagram-connect';
import { handleInstagramWebhook } from './instagram-webhook';
import { handleMediaRoutes } from './media';
import { handleOverviewRoutes } from './overview';
import { handlePageRoutes } from './pages';
import { handleRuleRoutes } from './rules';
import { handleTeamRoutes } from './team';
import { handleWhatsAppConnectRoutes, isWhatsAppConnectPath } from './whatsapp-connect';
import { handleWhatsAppWebhook } from './whatsapp-webhook';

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

export const ROUTE_TABLE: readonly RouteGroup[] = [
  {
    name: 'admin_main_only',
    portals: 'main',
    matches: (url) => isPathOrPrefix(url.pathname, '/api/admin'),
    handle: ({ request, env, url, isSecure, portal }) =>
      handleAccountRoutes(request, env, url, isSecure, portal),
  },
  {
    name: 'register_main_only',
    portals: 'main',
    matches: (url) => isPathOrPrefix(url.pathname, '/api/auth/register'),
    handle: ({ request, env, url, isSecure, portal }) =>
      handleAccountRoutes(request, env, url, isSecure, portal),
  },
  {
    name: 'instagram_connect',
    portals: 'main_and_team',
    matches: (url) => isPathOrPrefix(url.pathname, '/api/channels/instagram'),
    handle: ({ request, env, url, portal }) => handleInstagramConnect(request, env, url, portal),
  },
  {
    name: 'team',
    portals: 'main_and_team',
    matches: (url) => isPathOrPrefix(url.pathname, '/api/team'),
    handle: ({ request, env, url, isSecure, portal }) =>
      handleTeamRoutes(request, env, url, isSecure, portal),
  },
  {
    name: 'overview',
    portals: 'main_and_team',
    matches: (url) => isPathOrPrefix(url.pathname, '/api/overview'),
    handle: ({ request, env, url, portal }) => handleOverviewRoutes(request, env, url, portal),
  },
  {
    name: 'workspaces',
    portals: 'main_and_team',
    matches: (url) =>
      isPathOrPrefix(url.pathname, '/api/workspaces') ||
      isPathOrPrefix(url.pathname, '/api/workspace'),
    handle: ({ request, env, url, portal, ctx }) =>
      handleWorkspaceRoutes(request, env, url, portal, ctx),
  },
  {
    name: 'preflight_api',
    portals: 'main_and_team',
    matches: (url) => url.pathname.startsWith('/api/'),
    handle: ({ request, env, url, ctx, portal }) => preflightApi(request, env, url, ctx, portal),
  },
  {
    name: 'pages',
    portals: 'main_and_team',
    matches: (url) => !url.pathname.startsWith('/api/'),
    handle: ({ request, env, url, isSecure, portal }) =>
      handlePageRoutes(request, env, url, isSecure, portal),
  },
  {
    name: 'account',
    portals: 'main_and_team',
    matches: (url) => isPathOrPrefix(url.pathname, '/api/auth'),
    handle: ({ request, env, url, isSecure, portal }) =>
      handleAccountRoutes(request, env, url, isSecure, portal),
  },
  {
    name: 'profile',
    portals: 'main_and_team',
    matches: (url) =>
      url.pathname === '/api/business/profile' ||
      url.pathname === '/api/account/email' ||
      url.pathname === '/api/account/password',
    handle: ({ request, env, url, isSecure, portal }) =>
      handleProfileRoutes(request, env, url, isSecure, portal),
  },
  {
    name: 'whatsapp_connect',
    portals: 'main_and_team',
    matches: (url) => isWhatsAppConnectPath(url.pathname),
    handle: ({ request, env, url, isSecure, portal, ctx }) =>
      handleWhatsAppConnectRoutes(request, env, url, isSecure, portal, ctx),
  },
  {
    name: 'agenda',
    portals: 'main_and_team',
    matches: (url) =>
      url.pathname === '/api/professionals' ||
      isPathOrPrefix(url.pathname, '/api/appointments') ||
      isPathOrPrefix(url.pathname, '/api/agenda'),
    handle: ({ request, env, url, ctx, portal }) =>
      handleAgendaRoutes(request, env, url, ctx, portal),
  },
  {
    name: 'catalog',
    portals: 'main_and_team',
    matches: (url) => isPathOrPrefix(url.pathname, '/api/catalog'),
    handle: ({ request, env, url, portal }) => handleCatalogRoutes(request, env, url, portal),
  },
  {
    name: 'rules',
    portals: 'main_and_team',
    matches: (url) => isPathOrPrefix(url.pathname, '/api/rules'),
    handle: ({ request, env, url, portal }) => handleRuleRoutes(request, env, url, portal),
  },
  {
    name: 'config',
    portals: 'main_and_team',
    matches: (url) =>
      url.pathname === '/api/business/config' ||
      /^\/api\/channels\/[a-z][a-z0-9_-]*\/config$/.test(url.pathname),
    handle: ({ request, env, url, portal }) => handleConfigRoutes(request, env, url, portal),
  },
  {
    name: 'media',
    portals: 'main_and_team',
    matches: (url) => url.pathname === '/api/time' || url.pathname === '/api/media',
    handle: ({ request, env, url, portal }) => handleMediaRoutes(request, env, url, portal),
  },
];

function portalNotFoundResponse(url: URL, portalKind: 'main' | 'team'): Response {
  if (url.pathname.startsWith('/api/')) {
    return jsonResponse({ error: 'Rota indisponível neste portal.' }, 404);
  }
  if (portalKind === 'team') {
    return htmlResponse(
      '<!DOCTYPE html><html lang="pt-BR"><body><h2>Página não encontrada</h2></body></html>',
      404,
    );
  }
  return new Response('not found', { status: 404, headers: SECURITY_HEADERS });
}

export async function dispatchRequest(
  request: Request,
  env: Env,
  ctx?: ExecutionContext,
): Promise<Response> {
  try {
    return await routeRequest(request, env, ctx);
  } catch (error) {
    if (error instanceof AppError)
      return jsonResponse({ error: error.message, code: error.code }, error.status, error.headers);
    throw error;
  }
}

async function routeRequest(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';

  // 1. Assets estáticos (/js/*, /css/*) servidos em qualquer host (incl. subdomínios e 404)
  if (
    env.ASSETS &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    (url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/'))
  ) {
    return env.ASSETS.fetch(request);
  }

  // 2. Webhooks externos e mídia assinada da Meta (isentos de CSRF e resolução de portal)
  if (url.pathname === '/api/webhooks/stripe') return stripeWebhook(request, env, ctx);
  const instagramWebhook = await handleInstagramWebhook(request, env, url);
  if (instagramWebhook) return instagramWebhook;
  const instagramMedia = await serveInstagramMedia(request, env, url);
  if (instagramMedia) return instagramMedia;

  // 3. Resolução única do contexto de portal (domínio principal vs subdomínio da equipe)
  const portal = await resolvePortalHost(url, env.DB, env);
  if (portal.kind === 'unknown_subdomain') {
    if (url.pathname.startsWith('/api/')) {
      return jsonResponse(
        { error: 'Portal de equipe não encontrado.', code: 'TEAM_NOT_FOUND' },
        404,
      );
    }
    return htmlResponse(teamNotFoundHtml(portal.slug, portal.baseDomain), 404);
  }

  // 4. Webhook WhatsApp (isento de CSRF, restrito ao domínio principal)
  if (url.pathname.replace(/\/+$/, '') === '/webhook') {
    if (portal.kind !== 'main') return portalNotFoundResponse(url, portal.kind);
    return handleWhatsAppWebhook(request, env, url);
  }

  // 5. Proteção CSRF centralizada para mutações /api/*
  const csrfRejection = enforceCsrfProtection(request, url);
  if (csrfRejection) return csrfRejection;

  // 6. Dispatch declarativo respeitando a política de portal de cada grupo
  const context: DispatchContext = { request, env, url, isSecure, portal, ctx };
  for (const route of ROUTE_TABLE) {
    if (!route.matches(url, request.method)) continue;
    if (route.portals === 'main' && portal.kind !== 'main') {
      return portalNotFoundResponse(url, portal.kind);
    }
    const response = await route.handle(context);
    if (response) return response;
  }

  return portalNotFoundResponse(url, portal.kind);
}
