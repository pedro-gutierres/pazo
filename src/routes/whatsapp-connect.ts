import type { Env } from "../shared/types";
import { flushWhatsAppAlerts } from "../channels/whatsapp-health";
import { jsonResponse } from "../shared/http";
import { encryptTenantTokenForEnv, getPrimaryMetaAppSecret } from "../account/auth";
import {
  disconnectTenantWhatsApp,
  getTenantById,
  isPhoneNumberIdTakenByOtherTenant,
  updateTenantWhatsAppConnection,
} from "../db";
import {
  exchangeMetaOAuthCode,
  fetchMetaPhoneNumberInfo,
  inspectMetaDebugTokenWabaId,
  listWabaPhoneNumbers,
  subscribeAppToWaba,
} from "../channels/whatsapp";
import { requireActiveClinicUser, buildClinicWhatsAppStatus } from "./clinic-common";

export async function handleWhatsAppConnectRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean
): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/clinic/whatsapp/")) {
    return null;
  }

  // 1) STATUS DA CONEXÃO WHATSAPP DO NEGÓCIO
  if (url.pathname === "/api/clinic/whatsapp/status" && request.method === "GET") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    const { dbUser, canManageWorkspace } = check.auth;

    const tenant = await getTenantById(env.DB, dbUser.tenant_id);
    if (!tenant) {
      return jsonResponse({ error: "Negócio não encontrado." }, 404);
    }

    return jsonResponse({
      whatsapp: buildClinicWhatsAppStatus(tenant, env, url.origin),
      canManageWorkspace,
    });
  }

  // 2) META EMBEDDED SIGNUP (TROCA OAUTH CODE + WABA + PHONE + AES-256-GCM + WEBHOOK)
  if (url.pathname === "/api/clinic/whatsapp/embedded-signup" && request.method === "POST") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    const { dbUser } = check.auth;
    const tenantId = dbUser.tenant_id;

    try {
      const body = (await request.json()) as {
        code?: string;
        waba_id?: string | null;
        phone_number_id?: string | null;
      };

      const code = body.code?.trim();
      if (!code) {
        return jsonResponse({ error: "Código OAuth (code) da Meta é obrigatório." }, 400);
      }

      const appId = env.META_APP_ID?.trim();
      const appSecret = getPrimaryMetaAppSecret(env);
      if (!appId || !appSecret) {
        return jsonResponse(
          {
            error:
              "Meta Embedded Signup não configurado no servidor (defina META_APP_ID, META_EMBEDDED_CONFIG_ID e META_APP_SECRETS).",
          },
          503
        );
      }

      // 1. Troca authorization code por access_token
      const accessToken = await exchangeMetaOAuthCode(env, appId, appSecret, code);

      // 2. Resolve WABA ID (recebido via postMessage WA_EMBEDDED_SIGNUP ou via /debug_token)
      let wabaId = body.waba_id?.trim() || "";
      if (!wabaId) {
        wabaId = (await inspectMetaDebugTokenWabaId(env, appId, appSecret, accessToken)) || "";
      }
      if (!wabaId) {
        return jsonResponse(
          {
            error:
              "Não foi possível identificar o WABA ID (WhatsApp Business Account) nesta autorização. Refaça o fluxo selecionando a conta do WhatsApp Business.",
          },
          400
        );
      }

      // 3. Resolve Phone Number ID e metadados do número
      let phoneNumberId = body.phone_number_id?.trim() || "";
      let displayPhone: string | null = null;
      let verifiedName: string | null = null;
      let phoneValidated = false;

      if (!phoneNumberId) {
        const numbers = await listWabaPhoneNumbers(env, accessToken, wabaId);
        if (numbers.length > 0) {
          phoneNumberId = numbers[0].id;
          phoneValidated = true;
          displayPhone = numbers[0].display_phone_number || null;
          verifiedName = numbers[0].verified_name || null;
        }
      }

      if (!phoneNumberId) {
        return jsonResponse(
          {
            error:
              "Nenhum Phone Number ID foi selecionado ou encontrado na conta WhatsApp Business autorizada.",
          },
          400
        );
      }

      // 4. Garante isolamento multi-tenant antes de consultar/alterar recursos extras
      if (await isPhoneNumberIdTakenByOtherTenant(env.DB, phoneNumberId, tenantId)) {
        return jsonResponse(
          { error: "Este número WhatsApp (Phone Number ID) já está conectado a outro negócio na plataforma." },
          409
        );
      }

      if (!displayPhone || !verifiedName) {
        try {
          const phoneInfo = await fetchMetaPhoneNumberInfo(env, accessToken, phoneNumberId);
          phoneValidated = true;
          displayPhone = phoneInfo.display_phone_number || displayPhone;
          verifiedName = phoneInfo.verified_name || verifiedName;
        } catch (infoErr) {
          console.warn("[EMBEDDED_SIGNUP] Aviso ao buscar metadados do número:", String(infoErr));
        }
      }

      // 5. Assina o app no webhook do WABA
      const warnings: string[] = [];
      const subRes = await subscribeAppToWaba(env, accessToken, wabaId);
      if (!subRes.success && subRes.error) {
        warnings.push(subRes.error);
      }

      // 6. Criptografa token com AES-256-GCM e persiste no D1
      const encryptedToken = await encryptTenantTokenForEnv(accessToken, env);
      await updateTenantWhatsAppConnection(env.DB, tenantId, {
        phoneNumberId,
        wabaId,
        accessTokenEnc: encryptedToken,
        waDisplayPhone: displayPhone,
        waVerifiedName: verifiedName,
        markConnected: true,
        healthError: !phoneValidated ? 'number_unverified' : !subRes.success ? 'webhook_not_subscribed' : undefined,
      });

      if (phoneValidated && subRes.success) {
        await env.DB.prepare('UPDATE tenants SET whatsapp_diagnosed_at=?2 WHERE id=?1')
          .bind(tenantId, new Date().toISOString()).run();
      }

      const updatedTenant = await getTenantById(env.DB, tenantId);
      return jsonResponse({
        success: true,
        whatsapp: updatedTenant ? buildClinicWhatsAppStatus(updatedTenant, env, url.origin) : null,
        steps: {
          tokenExchanged: true,
          webhookSubscribed: subRes.success,
          warnings,
        },
      });
    } catch (err) {
      const msg = String(err);
      if (msg.includes("UNIQUE")) {
        return jsonResponse(
          { error: "Este Phone Number ID já está vinculado a outro negócio." },
          409
        );
      }
      console.error("Erro em POST /api/clinic/whatsapp/embedded-signup:", msg);
      return jsonResponse({ error: err instanceof Error ? err.message : "Erro ao concluir Embedded Signup." }, 400);
    }
  }

  // 3) DESCONECTAR WHATSAPP DO NEGÓCIO
  if (url.pathname === "/api/clinic/whatsapp/disconnect" && request.method === "POST") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    const { dbUser } = check.auth;

    if (await disconnectTenantWhatsApp(env.DB, dbUser.tenant_id)) {
      await flushWhatsAppAlerts(env, dbUser.tenant_id)
        .catch(() => console.error("[WHATSAPP_HEALTH] Falha ao iniciar envio do alerta."));
    }
    const updated = await getTenantById(env.DB, dbUser.tenant_id);

    return jsonResponse({
      success: true,
      whatsapp: updated ? buildClinicWhatsAppStatus(updated, env, url.origin) : null,
    });
  }

  return jsonResponse({ error: "Rota não encontrada" }, 404);
}
