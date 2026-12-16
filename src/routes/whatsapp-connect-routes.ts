import type { RequestPortalContext } from '../account';
import {
  disconnectWhatsApp,
  finishWhatsAppSignup,
  pendingWhatsAppSignup,
  processWhatsAppSyncRequests,
  revealWhatsAppPin,
  sendWhatsAppReviewDemo,
  startWhatsAppSignup,
  whatsappConnectRoutes,
  whatsAppReviewDemo,
  whatsappSyncStatus,
  WhatsAppSignupError,
  type WhatsAppSignupFailure,
} from '../channels';
import { requireBusiness } from '../app/workspace/workspace-session';
import { matchRoutePath } from '../shared/api-contract';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import { logError } from '../shared/log';
import type { Env, Tenant } from '../shared/types';
import { requireWorkspaceManager } from './route-auth';
import {
  matchRoute,
  readOptionalRouteBody,
  readRouteBody,
  routeResponse,
  unmatchedRoute,
} from './route-io';
import { buildWhatsAppConnectionStatus } from './workspace-common';

const routes = whatsappConnectRoutes;

export const isWhatsAppConnectPath = (pathname: string) =>
  Object.values(routes).some((route) => matchRoutePath(route.path, pathname));

const noStore = { 'cache-control': 'no-store' };

export async function handleWhatsAppConnectRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute(routes, request, url);
  if (unmatched) return unmatched;
  const {
    tenant,
    user,
    canManageWorkspace,
    portal: activePortal,
  } = await requireWorkspaceManager(request, env, portal);
  const reading = matchRoute(routes.status, request, url);
  const finishing = matchRoute(routes.finishSignup, request, url);
  if (activePortal.kind !== 'main' && !reading && !matchRoute(routes.disconnect, request, url)) {
    return jsonResponse(
      {
        error: 'A conexão com a Meta e a consulta do PIN ficam no painel principal (pazo.dev).',
        code: 'MAIN_DOMAIN_REQUIRED',
      },
      403,
      noStore,
    );
  }
  const reviewDemo =
    activePortal.kind === 'main' && tenant.owner_user_id === user.id
      ? whatsAppReviewDemo(env, tenant.id)
      : null;

  async function status(current: Tenant) {
    const value = buildWhatsAppConnectionStatus(current, env, url.origin);
    return {
      ...value,
      can_reveal_pin: Boolean(
        value.has_registration_pin &&
          activePortal.kind === 'main' &&
          current.owner_user_id === user.id,
      ),
      pending_signup_id:
        activePortal.kind === 'main' && value.embedded_signup.enabled
          ? await pendingWhatsAppSignup(env, current.id, user.id)
          : null,
      sync:
        current.whatsapp?.connection_mode === 'coexistence'
          ? await whatsappSyncStatus(env.DB, current)
          : [],
    };
  }

  try {
    if (reading) {
      return routeResponse(
        routes.status,
        {
          whatsapp: await status(tenant),
          canManageWorkspace,
          canConnectOAuth: activePortal.kind === 'main',
          reviewDemo: reviewDemo ? { recipientEnd: reviewDemo.recipient.slice(-4) } : null,
        },
        200,
        noStore,
      );
    }
    if (matchRoute(routes.reviewDemo, request, url)) {
      if (!reviewDemo) return jsonResponse({ error: 'Envio de teste indisponível.' }, 404, noStore);
      const result = await sendWhatsAppReviewDemo(env, reviewDemo);
      if (result.messageId !== undefined)
        return routeResponse(routes.reviewDemo, { messageId: result.messageId }, 200, noStore);
      return jsonResponse(
        { error: 'A Meta não confirmou o envio de teste.', code: result.code },
        502,
        noStore,
      );
    }
    if (matchRoute(routes.startSignup, request, url)) {
      if (!buildWhatsAppConnectionStatus(tenant, env, url.origin).embedded_signup.enabled) {
        return jsonResponse(
          { error: 'A conexão com a Meta está indisponível neste ambiente.' },
          503,
          noStore,
        );
      }
      const startOptions = await readOptionalRouteBody(routes.startSignup, request);
      return routeResponse(
        routes.startSignup,
        { attempt_id: await startWhatsAppSignup(env, tenant, user.id, startOptions) },
        201,
        noStore,
      );
    }
    const revealing = matchRoute(routes.revealPin, request, url);
    if (finishing || revealing) {
      if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) {
        return jsonResponse({ error: 'Envie os dados em JSON.' }, 415, noStore);
      }
      if (revealing) {
        const { currentPassword, channelAccountId } = await readRouteBody(
          routes.revealPin,
          request,
        );
        return routeResponse(
          routes.revealPin,
          { pin: await revealWhatsAppPin(env, tenant, user, currentPassword, channelAccountId) },
          200,
          noStore,
        );
      }
      const body = await readRouteBody(routes.finishSignup, request);
      await finishWhatsAppSignup(env, tenant, user.id, body);
      const updated = await requireBusiness(env.DB, tenant.id);
      if (updated.whatsapp?.connection_mode === 'coexistence' && ctx) {
        ctx.waitUntil(
          processWhatsAppSyncRequests(env, tenant.id).catch((error) =>
            logError('WA_SYNC_START_FAILED', { tenant_id: tenant.id, channel: 'whatsapp', error }),
          ),
        );
      }
      return routeResponse(
        routes.finishSignup,
        { success: true, whatsapp: await status(updated) },
        200,
        noStore,
      );
    }

    const disconnectOptions = await readOptionalRouteBody(routes.disconnect, request);
    await disconnectWhatsApp(env.DB, tenant.id, disconnectOptions);
    const updated = await requireBusiness(env.DB, tenant.id);
    return routeResponse(
      routes.disconnect,
      { success: true, whatsapp: await status(updated) },
      200,
      noStore,
    );
  } catch (error) {
    const pendingId = async () =>
      finishing ? { pending_signup_id: await pendingWhatsAppSignup(env, tenant.id, user.id) } : {};
    if (error instanceof WhatsAppSignupError) {
      const failure: WhatsAppSignupFailure = {
        error: error.message,
        code: error.code,
        ...(await pendingId()),
      };
      return jsonResponse(failure, error.status, noStore);
    }
    // Corpo malformado ou fora do formato: responde como as outras falhas, sem cache.
    if (error instanceof AppError)
      return jsonResponse(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        error.status,
        noStore,
      );
    logError('WHATSAPP_CONNECTION_FAILED', {
      tenant_id: tenant.id,
      channel: 'whatsapp',
      error,
      details: { path: url.pathname },
    });
    const failure: WhatsAppSignupFailure = {
      error: 'Não foi possível concluir a operação. Tente novamente.',
      ...(await pendingId()),
    };
    return jsonResponse(failure, 503, noStore);
  }
}
