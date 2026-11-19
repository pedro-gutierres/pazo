import type { ClinicWhatsAppStatus, Env, Tenant } from "../types";
import { jsonResponse } from "../http";
import { isWorkspaceOwner, resolveWorkspace } from "../workspace";
import {
  encryptTenantTokenForEnv,
  getPrimaryMetaAppSecret,
  getSessionFromRequest,
  hashPassword,
  isClinicAdminRole,
  isEncryptedTenantToken,
  makeLogoutCookie,
  resolveTenantAccessToken,
  verifyPassword,
} from "../auth";
import {
  countActiveClinicAdmins,
  createClinicUser,
  deleteClinicUser,
  disconnectTenantWhatsApp,
  getClinicUserById,
  getTenantById,
  getUserById,
  isConfiguredPhoneNumberId,
  isPhoneNumberIdTakenByOtherTenant,
  listClinicUsers,
  updateClinicProfile,
  updateClinicUser,
  updateOwnPassword,
  updateTenantWhatsAppConnection,
  type UserRecord,
} from "../db";
import {
  exchangeMetaOAuthCode,
  fetchMetaPhoneNumberInfo,
  getWabaSubscribedApps,
  inspectMetaDebugTokenWabaId,
  listWabaPhoneNumbers,
  registerWhatsAppPhoneNumber,
  subscribeAppToWaba,
} from "../whatsapp";

export interface ActiveClinicAuth {
  dbUser: UserRecord;
  canManageClinic: boolean;
}

export async function requireActiveClinicUser(
  request: Request,
  env: Env,
  adminOnly: boolean,
  isSecure: boolean
): Promise<{ auth: ActiveClinicAuth } | { response: Response }> {
  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  if (!session) {
    return { response: jsonResponse({ error: "Não autenticado" }, 401) };
  }

  const dbUser = await getUserById(env.DB, session.userId);
  if (!dbUser || dbUser.active === 0) {
    return {
      response: jsonResponse(
        { error: "Sessão encerrada ou usuário pausado pelo administrador." },
        401,
        { "Set-Cookie": makeLogoutCookie(isSecure) }
      ),
    };
  }

  const url = new URL(request.url);
  const workspaceIdentifier =
    url.searchParams.get("w") ||
    url.searchParams.get("workspace") ||
    request.headers.get("X-Workspace-Id") ||
    request.headers.get("X-Workspace-Slug") ||
    session.activeWorkspaceSlug ||
    session.tenantId ||
    dbUser.tenant_id;

  let targetTenant: Tenant | null = null;
  if (workspaceIdentifier) {
    targetTenant = await resolveWorkspace(env.DB, workspaceIdentifier);
  }

  const targetTenantId = targetTenant ? targetTenant.id : (session.tenantId || dbUser.tenant_id);
  let hasWorkspaceAccess = Boolean(dbUser.tenant_id && dbUser.tenant_id === targetTenantId);
  if (!hasWorkspaceAccess && targetTenantId) {
    const isOwner = targetTenant?.owner_user_id === dbUser.id;
    if (isOwner) {
      hasWorkspaceAccess = true;
    } else {
      const member = await env.DB.prepare(
        "SELECT id FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2"
      ).bind(targetTenantId, dbUser.id).first();
      if (member) hasWorkspaceAccess = true;
    }
  }

  if (!hasWorkspaceAccess && targetTenantId) {
    return {
      response: jsonResponse(
        { error: "Sessão encerrada ou usuário pausado pelo administrador." },
        401,
        { "Set-Cookie": makeLogoutCookie(isSecure) }
      ),
    };
  }

  const canManageClinic = isClinicAdminRole(dbUser.email, dbUser.role, env);
  if (adminOnly && !canManageClinic) {
    return {
      response: jsonResponse(
        { error: "Apenas administradores da clínica podem alterar esta configuração." },
        403
      ),
    };
  }

  return { auth: { dbUser: { ...dbUser, tenant_id: targetTenantId }, canManageClinic } };
}

export function buildClinicWhatsAppStatus(
  tenant: Tenant,
  env: Env,
  origin: string
): ClinicWhatsAppStatus {
  const configured = isConfiguredPhoneNumberId(tenant.phone_number_id);
  const rawToken = tenant.access_token_enc?.trim();
  const hasCustomToken = Boolean(rawToken);

  let tokenSource: ClinicWhatsAppStatus["token_source"] = "none";
  if (hasCustomToken) {
    tokenSource = isEncryptedTenantToken(rawToken) ? "custom_encrypted" : "custom_plain";
  } else if (env.WA_LAB_TOKEN?.trim()) {
    tokenSource = "lab_fallback";
  }

  const appId = env.META_APP_ID?.trim() || null;
  const configId = env.META_EMBEDDED_CONFIG_ID?.trim() || null;
  const appSecret = getPrimaryMetaAppSecret(env);

  const missingEnv: string[] = [];
  if (!appId) missingEnv.push("META_APP_ID");
  if (!configId) missingEnv.push("META_EMBEDDED_CONFIG_ID");
  if (!appSecret) missingEnv.push("META_APP_SECRET / META_APP_SECRETS");

  return {
    configured,
    phone_number_id: configured ? tenant.phone_number_id : null,
    raw_phone_number_id: tenant.phone_number_id,
    waba_id: tenant.waba_id || null,
    has_custom_token: hasCustomToken,
    token_source: tokenSource,
    display_phone_number: tenant.wa_display_phone || null,
    verified_name: tenant.wa_verified_name || null,
    connected_at: tenant.wa_connected_at || null,
    webhook_url: `${origin}/webhook`,
    verify_token_configured: Boolean(env.WA_VERIFY_TOKEN?.trim()),
    app_secrets_configured: Boolean(env.META_APP_SECRETS?.trim()),
    embedded_signup: {
      enabled: missingEnv.length === 0,
      app_id: appId,
      config_id: configId,
      graph_version: env.GRAPH_VERSION || "v26.0",
      missing_env: missingEnv,
    },
  };
}

export function serializeClinicSummary(tenant: Tenant) {
  return {
    id: tenant.id,
    name: tenant.name,
    legal_name: tenant.legal_name ?? null,
    cnpj: tenant.cnpj ?? null,
    admin_phone: tenant.admin_phone ?? null,
    responsible_name: tenant.responsible_name ?? null,
    contact_email: tenant.contact_email ?? null,
    active: tenant.active === 1,
    created_at: tenant.created_at ?? null,
  };
}

