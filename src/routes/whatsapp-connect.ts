import type { Env } from "../shared/types";
import { flushWhatsAppAlerts, recordWhatsAppFailure, recordWhatsAppHealth } from "../channels/whatsapp-health";
import { jsonResponse } from "../shared/http";
import {
  encryptTenantTokenForEnv,
  resolveTenantAccessToken,
  getPrimaryMetaAppSecret,
  isEncryptedTenantToken,
} from "../account/auth";
import {
  disconnectTenantWhatsApp,
  getTenantById,
  isPhoneNumberIdTakenByOtherTenant,
  updateTenantWhatsAppConnection,
  isConfiguredPhoneNumberId,
} from "../db";
import {
  exchangeMetaOAuthCode,
  fetchMetaPhoneNumberInfo,
  getWabaSubscribedApps,
  inspectMetaDebugTokenWabaId,
  listWabaPhoneNumbers,
  registerWhatsAppPhoneNumber,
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
  // 4) STATUS DA CONEXÃO WHATSAPP DA CLÍNICA
  if (url.pathname === "/api/clinic/whatsapp/status" && request.method === "GET") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    const { dbUser, canManageWorkspace } = check.auth;

    const tenant = await getTenantById(env.DB, dbUser.tenant_id);
    if (!tenant) {
      return jsonResponse({ error: "Clínica não encontrada." }, 404);
    }

    return jsonResponse({
      whatsapp: buildClinicWhatsAppStatus(tenant, env, url.origin),
      canManageWorkspace,
    });
  }

  // 5) META EMBEDDED SIGNUP (TROCA OAUTH CODE + WABA + PHONE + AES-256-GCM + WEBHOOK)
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
        pin?: string | null;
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

      const pin = body.pin?.trim() || "";
      if (pin && !/^\d{6}$/.test(pin)) {
        return jsonResponse({ error: "O PIN de registro da Cloud API deve ter exatamente 6 dígitos numéricos." }, 400);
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
          { error: "Este número WhatsApp (Phone Number ID) já está conectado a outra clínica na plataforma." },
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

      // 5. Assina o app no webhook do WABA e (opcionalmente) registra o número com PIN de 6 dígitos
      const warnings: string[] = [];
      const subRes = await subscribeAppToWaba(env, accessToken, wabaId);
      if (!subRes.success && subRes.error) {
        warnings.push(subRes.error);
      }

      let phoneRegistered = false;
      if (pin) {
        const regRes = await registerWhatsAppPhoneNumber(env, accessToken, phoneNumberId, pin);
        phoneRegistered = regRes.success;
        if (!regRes.success && regRes.error) {
          warnings.push(regRes.error);
        }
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
        healthError: !phoneValidated ? 'number_unverified' : !subRes.success ? 'webhook_not_subscribed'
          : pin && !phoneRegistered ? 'number_registration_failed' : undefined,
      });

      if (phoneValidated && subRes.success && (!pin || phoneRegistered)) await env.DB.prepare('UPDATE tenants SET whatsapp_diagnosed_at=?2 WHERE id=?1')
        .bind(tenantId, new Date().toISOString()).run();

      const updatedTenant = await getTenantById(env.DB, tenantId);
      return jsonResponse({
        success: true,
        whatsapp: updatedTenant ? buildClinicWhatsAppStatus(updatedTenant, env, url.origin) : null,
        steps: {
          tokenExchanged: true,
          webhookSubscribed: subRes.success,
          phoneRegistered,
          warnings,
        },
      });
    } catch (err) {
      const msg = String(err);
      if (msg.includes("UNIQUE")) {
        return jsonResponse(
          { error: "Este Phone Number ID já está vinculado a outra clínica." },
          409
        );
      }
      console.error("Erro em POST /api/clinic/whatsapp/embedded-signup:", msg);
      return jsonResponse({ error: err instanceof Error ? err.message : "Erro ao concluir Embedded Signup." }, 400);
    }
  }

  // 6) CONEXÃO MANUAL / AVANÇADA (CREDENCIAIS PRÓPRIAS DA CLÍNICA VALIDADAS NA META)
  if (url.pathname === "/api/clinic/whatsapp/manual" && request.method === "POST") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    const { dbUser } = check.auth;
    const tenantId = dbUser.tenant_id;

    try {
      const body = (await request.json()) as {
        phoneNumberId?: string;
        wabaId?: string | null;
        accessToken?: string | null;
      };

      const phoneNumberId = body.phoneNumberId?.trim() || "";
      const wabaId = body.wabaId?.trim() || null;
      const providedToken = body.accessToken?.trim() || "";

      if (!/^\d{5,32}$/.test(phoneNumberId)) {
        return jsonResponse({ error: "Phone Number ID inválido (informe apenas os dígitos do ID da Meta)." }, 400);
      }
      if (wabaId && !/^\d{5,32}$/.test(wabaId)) {
        return jsonResponse({ error: "WABA ID inválido (informe apenas dígitos)." }, 400);
      }

      if (await isPhoneNumberIdTakenByOtherTenant(env.DB, phoneNumberId, tenantId)) {
        return jsonResponse({ error: "Este Phone Number ID já está conectado a outra clínica." }, 409);
      }

      const tenant = await getTenantById(env.DB, tenantId);
      if (!tenant) {
        return jsonResponse({ error: "Clínica não encontrada." }, 404);
      }

      // Regra estrita: clínicas regulares precisam de token próprio (novo ou já salvo em access_token_enc)
      let effectiveToken: string | null = providedToken || null;
      if (!effectiveToken && tenant.access_token_enc?.trim()) {
        effectiveToken = await resolveTenantAccessToken(tenant, env);
      }
      if (!effectiveToken && tenantId === "lab") {
        effectiveToken = env.WA_LAB_TOKEN?.trim() || null;
      }

      if (!effectiveToken) {
        return jsonResponse(
          { error: "Informe o Access Token da Meta próprio desta clínica para validar e conectar o número." },
          400
        );
      }

      const phoneInfo = await fetchMetaPhoneNumberInfo(env, effectiveToken, phoneNumberId);

      const warnings: string[] = [];
      let webhookSubscribed = false;
      if (wabaId) {
        const subRes = await subscribeAppToWaba(env, effectiveToken, wabaId);
        webhookSubscribed = subRes.success;
        if (!subRes.success && subRes.error) warnings.push(subRes.error);
      }

      const encryptedToken = providedToken
        ? await encryptTenantTokenForEnv(providedToken, env)
        : undefined;

      await updateTenantWhatsAppConnection(env.DB, tenantId, {
        phoneNumberId,
        wabaId,
        accessTokenEnc: encryptedToken,
        waDisplayPhone: phoneInfo.display_phone_number || null,
        waVerifiedName: phoneInfo.verified_name || null,
        markConnected: true,
        healthError: wabaId && !webhookSubscribed ? 'webhook_not_subscribed' : undefined,
      });

      if (!wabaId || webhookSubscribed) await env.DB.prepare('UPDATE tenants SET whatsapp_diagnosed_at=?2 WHERE id=?1')
        .bind(tenantId, new Date().toISOString()).run();

      const updatedTenant = await getTenantById(env.DB, tenantId);
      return jsonResponse({
        success: true,
        whatsapp: updatedTenant ? buildClinicWhatsAppStatus(updatedTenant, env, url.origin) : null,
        webhookSubscribed,
        warnings,
      });
    } catch (err) {
      const msg = String(err);
      if (msg.includes("UNIQUE")) {
        return jsonResponse({ error: "Este Phone Number ID já está vinculado a outra clínica." }, 409);
      }
      console.error("Erro em POST /api/clinic/whatsapp/manual:", msg);
      return jsonResponse({ error: err instanceof Error ? err.message : "Falha ao validar credenciais na Meta." }, 400);
    }
  }

  // 7) DIAGNÓSTICO DE CONEXÃO & WEBHOOK (NUNCA FAZ FALLBACK PARA NÚMERO LAB)
  if (url.pathname === "/api/clinic/whatsapp/diagnose" && request.method === "POST") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    const { dbUser } = check.auth;

    const tenant = await getTenantById(env.DB, dbUser.tenant_id);
    if (!tenant) {
      return jsonResponse({ error: "Clínica não encontrada." }, 404);
    }

    const checks: Array<{ key: string; label: string; status: "ok" | "warn" | "fail"; detail: string }> = [];

    checks.push({
      key: "tenant_active",
      label: "Status da Clínica na Plataforma",
      status: tenant.active === 1 ? "ok" : "fail",
      detail: tenant.active === 1 ? "Clínica ativa para automação." : "Clínica pausada pelo Super Admin.",
    });

    const hasPhoneId = isConfiguredPhoneNumberId(tenant.phone_number_id);
    checks.push({
      key: "phone_number_id",
      label: "Phone Number ID (Meta)",
      status: hasPhoneId ? "ok" : "fail",
      detail: hasPhoneId
        ? `Configurado (${tenant.phone_number_id})`
        : `Não configurado (${tenant.phone_number_id}). Sem fallback para número de laboratório.`,
    });

    const hasOwnToken = Boolean(tenant.access_token_enc?.trim());
    const resolvedToken = hasPhoneId ? await resolveTenantAccessToken(tenant, env) : null;
    if (hasOwnToken && resolvedToken) {
      checks.push({
        key: "token",
        label: "Token de Acesso WhatsApp",
        status: "ok",
        detail: isEncryptedTenantToken(tenant.access_token_enc)
          ? "Token próprio criptografado em AES-256-GCM."
          : "Token próprio configurado.",
      });
    } else if (!hasOwnToken && tenant.id === "lab" && resolvedToken) {
      checks.push({
        key: "token",
        label: "Token de Acesso WhatsApp",
        status: "ok",
        detail: "Ambiente de laboratório usando WA_LAB_TOKEN.",
      });
    } else if (!hasOwnToken && resolvedToken) {
      checks.push({
        key: "token",
        label: "Token de Acesso WhatsApp",
        status: "warn",
        detail: "Sem token próprio em access_token_enc; operando via fallback WA_LAB_TOKEN.",
      });
    } else {
      checks.push({
        key: "token",
        label: "Token de Acesso WhatsApp",
        status: "fail",
        detail: hasOwnToken
          ? "Falha ao descriptografar o token armazenado. Reconecte via Embedded Signup ou informe um novo token."
          : "Nenhum token configurado para esta clínica.",
      });
    }

    const webhookReady = Boolean(env.WA_VERIFY_TOKEN?.trim()) && Boolean(env.META_APP_SECRETS?.trim());
    checks.push({
      key: "server_webhook",
      label: "Segredos de Webhook no Servidor",
      status: webhookReady ? "ok" : "warn",
      detail: webhookReady
        ? `Webhook pronto em ${url.origin}/webhook (assinatura HMAC e verify_token ativos).`
        : "WA_VERIFY_TOKEN ou META_APP_SECRETS ausentes no ambiente.",
    });

    let canSubscribeWebhook = false;

    if (hasPhoneId && resolvedToken) {
      try {
        const info = await fetchMetaPhoneNumberInfo(env, resolvedToken, tenant.phone_number_id);
        await env.DB.prepare(`UPDATE tenants SET wa_display_phone=coalesce(?4,wa_display_phone),
          wa_verified_name=coalesce(?5,wa_verified_name)
          WHERE id=?1 AND phone_number_id=?2 AND access_token_enc IS ?3`)
          .bind(tenant.id,tenant.phone_number_id,tenant.access_token_enc ?? null,
            info.display_phone_number || null,info.verified_name || null).run();
        checks.push({
          key: "graph_phone",
          label: "Consulta ao Número na Graph API",
          status: "ok",
          detail: `${info.display_phone_number || tenant.phone_number_id} • ${info.verified_name || "Sem nome verificado"} • Qualidade: ${info.quality_rating || "N/A"} • Status: ${info.code_verification_status || "N/A"}`,
        });
      } catch (err) {
        await recordWhatsAppFailure(env,tenant,err);
        checks.push({
          key: "graph_phone",
          label: "Consulta ao Número na Graph API",
          status: "fail",
          detail: err instanceof Error ? err.message : "Erro ao consultar Graph API.",
        });
      }

      if (tenant.waba_id) {
        const subCheck = await getWabaSubscribedApps(env, resolvedToken, tenant.waba_id);
        if (subCheck.error) {
          checks.push({
            key: "waba_webhook",
            label: "Assinatura Webhook no WABA",
            status: "warn",
            detail: subCheck.error,
          });
          canSubscribeWebhook = true;
        } else if (subCheck.subscribed && Boolean(env.META_APP_ID && subCheck.apps.some(app => app.id === env.META_APP_ID))) {
          const appNames = subCheck.apps.map((a) => a.name || a.id).filter(Boolean).join(", ");
          checks.push({
            key: "waba_webhook",
            label: "Assinatura Webhook no WABA",
            status: "ok",
            detail: `App assinado no WABA ${tenant.waba_id}${appNames ? ` (${appNames})` : ""}.`,
          });
        } else {
          checks.push({
            key: "waba_webhook",
            label: "Assinatura Webhook no WABA",
            status: "fail",
            detail: `Não foi possível confirmar o aplicativo do Pazo nos webhooks do WABA ${tenant.waba_id}. Clique em "Assinar Webhook Agora".`,
          });
          canSubscribeWebhook = true;
        }
      } else {
        checks.push({
          key: "waba_webhook",
          label: "Assinatura Webhook no WABA",
          status: "warn",
          detail: "WABA ID não informado; não foi possível verificar a assinatura de webhooks do WABA.",
        });
      }
    }

    const hasFail = checks.some((c) => c.status === "fail");
    const hasWarn = checks.some((c) => c.status === "warn");
    if (!hasFail && !hasWarn) await recordWhatsAppHealth(env,tenant,'connected');
    else if (hasPhoneId && !resolvedToken) await recordWhatsAppHealth(env,tenant,'disconnected','credential_unavailable');
    else if (checks.some(check => check.key==='waba_webhook' && check.status==='fail'))
      await recordWhatsAppHealth(env,tenant,'configuration','webhook_not_subscribed');
    await env.DB.prepare(`UPDATE tenants SET whatsapp_diagnosed_at=?2
      WHERE id=?1 AND phone_number_id=?3 AND access_token_enc IS ?4`)
      .bind(tenant.id,!hasFail && !hasWarn ? new Date().toISOString() : null,
        tenant.phone_number_id,tenant.access_token_enc ?? null).run();
    const refreshed = await getTenantById(env.DB, dbUser.tenant_id);

    return jsonResponse({
      summary: hasFail ? "error" : hasWarn ? "warning" : "ok",
      canSubscribeWebhook,
      checks,
      whatsapp: refreshed ? buildClinicWhatsAppStatus(refreshed, env, url.origin) : null,
    });
  }

  // 8) ASSINAR / REASSINAR WEBHOOK DO WABA
  if (url.pathname === "/api/clinic/whatsapp/subscribe" && request.method === "POST") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    const { dbUser } = check.auth;

    const tenant = await getTenantById(env.DB, dbUser.tenant_id);
    if (!tenant || !isConfiguredPhoneNumberId(tenant.phone_number_id) || !tenant.waba_id) {
      return jsonResponse({ error: "Conecte um número e WABA ID antes de assinar o webhook." }, 400);
    }

    const token = await resolveTenantAccessToken(tenant, env);
    if (!token) {
      return jsonResponse({ error: "Token WhatsApp não encontrado para esta clínica." }, 400);
    }

    const subRes = await subscribeAppToWaba(env, token, tenant.waba_id);
    if (!subRes.success) {
      return jsonResponse({ error: subRes.error || "Falha ao assinar webhook no WABA." }, 400);
    }

    return jsonResponse({ success: true });
  }

  // 9) DESCONECTAR WHATSAPP DA CLÍNICA
  if (url.pathname === "/api/clinic/whatsapp/disconnect" && request.method === "POST") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    const { dbUser } = check.auth;

    if (await disconnectTenantWhatsApp(env.DB, dbUser.tenant_id)) await flushWhatsAppAlerts(env,dbUser.tenant_id)
      .catch(() => console.error("[WHATSAPP_HEALTH] Falha ao iniciar envio do alerta."));
    const updated = await getTenantById(env.DB, dbUser.tenant_id);

    return jsonResponse({
      success: true,
      whatsapp: updated ? buildClinicWhatsAppStatus(updated, env, url.origin) : null,
    });
  }

  return jsonResponse({ error: "Rota não encontrada" }, 404);
}
