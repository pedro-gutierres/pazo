import type { Env, Tenant } from '../shared/types';
import {
  disconnectWhatsApp,
  flushWhatsAppAlerts,
  sendWhatsAppReviewDemo,
  whatsAppReviewDemo,
} from '../channels';
import { jsonResponse, readJsonBody, readOptionalJsonBody } from '../shared/http';
import { AppError } from '../shared/errors';
import {
  registrationPinBody,
  whatsappDisconnectBody,
  whatsappSignupBody,
  whatsappSignupStartBody,
} from '../channels';
import { getTenantById } from '../app/tenant';
import {
  finishWhatsAppSignup,
  pendingWhatsAppSignup,
  revealWhatsAppPin,
  startWhatsAppSignup,
  WhatsAppSignupError,
} from '../channels';
import { processWhatsAppSyncRequests, whatsappSyncStatus } from '../channels';
import { requireActiveWorkspaceUser, buildWhatsAppConnectionStatus } from './workspace-common';
import type { RequestPortalContext } from '../account';
import { logError } from '../shared/log';

const base = '/api/channels/whatsapp/';
export const whatsappConnectActions = [
  'status',
  'embedded-signup/start',
  'embedded-signup',
  'registration-pin',
  'disconnect',
  'review-demo',
] as const;

export const isWhatsAppConnectPath = (pathname: string) =>
  pathname.startsWith(base) &&
  (whatsappConnectActions as readonly string[]).includes(pathname.slice(base.length));
const noStore = { 'cache-control': 'no-store' };
const bodyLimit = 16 * 1024;

export async function handleWhatsAppConnectRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal?: RequestPortalContext,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  if (!isWhatsAppConnectPath(url.pathname)) return null;
  const action = url.pathname.slice(base.length);
  if (request.method !== (action === 'status' ? 'GET' : 'POST')) {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }
  const check = await requireActiveWorkspaceUser(request, env, true, isSecure, portal);
  if ('response' in check) return check.response;
  const { dbUser, canManageWorkspace, portal: activePortal } = check.auth;
  if (activePortal.kind !== 'main' && action !== 'status' && action !== 'disconnect') {
    return jsonResponse(
      {
        error: 'A conexão com a Meta e a consulta do PIN ficam no painel principal (pazo.dev).',
        code: 'MAIN_DOMAIN_REQUIRED',
      },
      403,
      noStore,
    );
  }
  const tenant = await getTenantById(env.DB, dbUser.tenant_id);
  if (!tenant) return jsonResponse({ error: 'Negócio não encontrado.' }, 404);
  const reviewDemo =
    activePortal.kind === 'main' && tenant.owner_user_id === dbUser.id
      ? whatsAppReviewDemo(env, tenant.id)
      : null;

  async function status(current: Tenant) {
    const value = buildWhatsAppConnectionStatus(current, env, url.origin);
    return {
      ...value,
      can_reveal_pin: Boolean(
        value.has_registration_pin &&
          activePortal.kind === 'main' &&
          current.owner_user_id === dbUser.id,
      ),
      pending_signup_id:
        activePortal.kind === 'main' && value.embedded_signup.enabled
          ? await pendingWhatsAppSignup(env, current.id, dbUser.id)
          : null,
      sync:
        current.whatsapp?.connection_mode === 'coexistence'
          ? await whatsappSyncStatus(env.DB, current)
          : [],
    };
  }

  try {
    if (action === 'status') {
      return jsonResponse(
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
    if (action === 'review-demo') {
      if (!reviewDemo) return jsonResponse({ error: 'Envio de teste indisponível.' }, 404, noStore);
      const result = await sendWhatsAppReviewDemo(env, reviewDemo);
      if ('messageId' in result) return jsonResponse(result, 200, noStore);
      return jsonResponse(
        { error: 'A Meta não confirmou o envio de teste.', code: result.code },
        502,
        noStore,
      );
    }
    if (action === 'embedded-signup/start') {
      if (!buildWhatsAppConnectionStatus(tenant, env, url.origin).embedded_signup.enabled) {
        return jsonResponse(
          { error: 'A conexão com a Meta está indisponível neste ambiente.' },
          503,
          noStore,
        );
      }
      const startOptions = await readOptionalJsonBody(request, whatsappSignupStartBody, bodyLimit);
      return jsonResponse(
        { attempt_id: await startWhatsAppSignup(env, tenant, dbUser.id, startOptions) },
        201,
        noStore,
      );
    }
    if (action === 'embedded-signup' || action === 'registration-pin') {
      if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) {
        return jsonResponse({ error: 'Envie os dados em JSON.' }, 415, noStore);
      }
      if (action === 'registration-pin') {
        const { currentPassword, channelAccountId } = await readJsonBody(
          request,
          registrationPinBody,
          bodyLimit,
        );
        return jsonResponse(
          { pin: await revealWhatsAppPin(env, tenant, dbUser, currentPassword, channelAccountId) },
          200,
          noStore,
        );
      }
      const body = await readJsonBody(request, whatsappSignupBody, bodyLimit);
      await finishWhatsAppSignup(env, tenant, dbUser.id, body);
      const updated = await getTenantById(env.DB, tenant.id);
      if (updated?.whatsapp?.connection_mode === 'coexistence' && ctx) {
        ctx.waitUntil(
          processWhatsAppSyncRequests(env, tenant.id).catch((error) =>
            logError('WA_SYNC_START_FAILED', { tenant_id: tenant.id, channel: 'whatsapp', error }),
          ),
        );
      }
      return jsonResponse(
        { success: true, whatsapp: updated ? await status(updated) : null },
        200,
        noStore,
      );
    }

    const disconnectOptions = await readOptionalJsonBody(
      request,
      whatsappDisconnectBody,
      bodyLimit,
    );
    if (await disconnectWhatsApp(env.DB, tenant.id, disconnectOptions)) {
      await flushWhatsAppAlerts(env, tenant.id).catch((error) =>
        logError('WHATSAPP_HEALTH_ALERT_FAILED', {
          tenant_id: tenant.id,
          channel: 'whatsapp',
          error,
        }),
      );
    }
    const updated = await getTenantById(env.DB, tenant.id);
    return jsonResponse(
      { success: true, whatsapp: updated ? await status(updated) : null },
      200,
      noStore,
    );
  } catch (error) {
    if (error instanceof WhatsAppSignupError) {
      return jsonResponse(
        {
          error: error.message,
          code: error.code,
          pending_signup_id:
            action === 'embedded-signup'
              ? await pendingWhatsAppSignup(env, tenant.id, dbUser.id)
              : undefined,
        },
        error.status,
        noStore,
      );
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
      details: { action },
    });
    return jsonResponse(
      {
        error: 'Não foi possível concluir a operação. Tente novamente.',
        pending_signup_id:
          action === 'embedded-signup'
            ? await pendingWhatsAppSignup(env, tenant.id, dbUser.id)
            : undefined,
      },
      503,
      noStore,
    );
  }
}
