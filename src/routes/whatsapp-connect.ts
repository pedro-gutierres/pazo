import type { Env, Tenant } from '../shared/types';
import { flushWhatsAppAlerts, sendWhatsAppReviewDemo, whatsAppReviewDemo } from '../channels';
import { jsonResponse, readBounded } from '../shared/http';
import { disconnectTenantWhatsApp, getTenantById } from '../db';
import {
  finishWhatsAppSignup,
  pendingWhatsAppSignup,
  revealWhatsAppPin,
  startWhatsAppSignup,
  WhatsAppSignupError,
} from '../channels';
import { processWhatsAppSyncRequests, whatsappSyncStatus } from '../channels';
import { requireActiveClinicUser, buildClinicWhatsAppStatus } from './clinic-common';
import type { RequestPortalContext } from '../account/portal-host';

const base = '/api/clinic/whatsapp/';
const noStore = { 'cache-control': 'no-store' };

export async function handleWhatsAppConnectRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal?: RequestPortalContext,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  if (!url.pathname.startsWith(base)) return null;
  const action = url.pathname.slice(base.length);
  if (
    action !== 'status' &&
    ![
      'embedded-signup/start',
      'embedded-signup',
      'registration-pin',
      'disconnect',
      'review-demo',
    ].includes(action)
  ) {
    return jsonResponse({ error: 'Rota não encontrada' }, 404);
  }
  if (request.method !== (action === 'status' ? 'GET' : 'POST')) {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }
  const check = await requireActiveClinicUser(request, env, true, isSecure, portal);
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
    const value = buildClinicWhatsAppStatus(current, env, url.origin);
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
        current.wa_connection_mode === 'coexistence'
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
      if (!buildClinicWhatsAppStatus(tenant, env, url.origin).embedded_signup.enabled) {
        return jsonResponse(
          { error: 'A conexão com a Meta está indisponível neste ambiente.' },
          503,
          noStore,
        );
      }
      return jsonResponse(
        { attempt_id: await startWhatsAppSignup(env, tenant, dbUser.id) },
        201,
        noStore,
      );
    }
    if (action === 'embedded-signup' || action === 'registration-pin') {
      if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) {
        return jsonResponse({ error: 'Envie os dados em JSON.' }, 415, noStore);
      }
      const body = await readBounded(request.body, 16 * 1024)
        .then((raw) => JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>)
        .catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return jsonResponse({ error: 'Dados inválidos.' }, 400, noStore);
      }
      if (action === 'registration-pin') {
        return jsonResponse(
          { pin: await revealWhatsAppPin(env, tenant, dbUser, body.currentPassword) },
          200,
          noStore,
        );
      }
      await finishWhatsAppSignup(env, tenant, dbUser.id, body);
      const updated = await getTenantById(env.DB, tenant.id);
      if (updated?.wa_connection_mode === 'coexistence' && ctx) {
        ctx.waitUntil(
          processWhatsAppSyncRequests(env, tenant.id).catch(() =>
            console.error('[WA_SYNC_START_FAILED]'),
          ),
        );
      }
      return jsonResponse(
        { success: true, whatsapp: updated ? await status(updated) : null },
        200,
        noStore,
      );
    }

    if (await disconnectTenantWhatsApp(env.DB, tenant.id)) {
      await flushWhatsAppAlerts(env, tenant.id).catch(() =>
        console.error('[WHATSAPP_HEALTH] Falha ao iniciar envio do alerta.'),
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
    console.error('[WHATSAPP_CONNECTION_FAILED]', { action, tenantId: tenant.id });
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
