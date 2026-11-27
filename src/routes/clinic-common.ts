import type { ClinicWhatsAppStatus, Env, Tenant } from "../shared/types";
import { jsonResponse } from "../shared/http";
import { requireSession } from '../account/api-auth';
import { getPrimaryMetaAppSecret, isEncryptedTenantToken } from '../account/auth';
import { isConfiguredPhoneNumberId, type UserRecord } from '../db';

export interface ActiveClinicAuth {
  dbUser: UserRecord;
  canManageWorkspace: boolean;
}

export async function requireActiveClinicUser(
  request: Request,
  env: Env,
  adminOnly: boolean,
  _isSecure: boolean
): Promise<{ auth: ActiveClinicAuth } | { response: Response }> {
  const context = await requireSession(request, env);
  if ('response' in context) return { response: context.response };
  if (adminOnly && !context.canManageWorkspace) {
    return { response: jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403) };
  }
  return { auth: { dbUser: { ...context.user, tenant_id: context.tenant.id }, canManageWorkspace: context.canManageWorkspace } };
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
    health_status: tenant.wa_health_status ?? 'unknown',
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

