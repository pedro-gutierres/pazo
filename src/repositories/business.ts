import type { Tenant, BotConfig, TenantTrialInfo } from '../types';
import { tenantOfferSelect, tenantOfferFrom } from '../plans';
import { BUSINESS_FIELDS, CHANNEL_FIELDS } from '../channel-config';
import { isCrucialConfigComplete } from '../business-rules';

export async function getTenantByPhoneNumberId(db: D1Database, phoneNumberId: string): Promise<Tenant | null> {
  return db
    .prepare(`SELECT ${tenantOfferSelect} ${tenantOfferFrom} WHERE tenants.phone_number_id = ?1`)
    .bind(phoneNumberId)
    .first<Tenant>();
}

export async function getTenantById(db: D1Database, tenantId: string): Promise<Tenant | null> {
  return db
    .prepare(`SELECT ${tenantOfferSelect} ${tenantOfferFrom} WHERE tenants.id = ?1`)
    .bind(tenantId)
    .first<Tenant>();
}

export function isConfiguredPhoneNumberId(phoneNumberId?: string | null): boolean {
  const trimmed = phoneNumberId?.trim();
  return Boolean(trimmed && !trimmed.startsWith("unconfigured:"));
}

export async function getTenantConfig(db: D1Database, tenantId: string): Promise<BotConfig | null> {
  const row = await db
    .prepare("SELECT bot_config FROM tenants WHERE id = ?1")
    .bind(tenantId)
    .first<{ bot_config: string }>();
  if (!row || !row.bot_config) return null;
  try {
    return JSON.parse(row.bot_config) as BotConfig;
  } catch {
    return null;
  }
}

export async function patchTenantConfig(
  db: D1Database,
  tenantId: string,
  area: 'business' | 'channel',
  patch: Record<string, unknown>,
  channel = 'whatsapp',
): Promise<BotConfig> {
  const allowed = new Set<string>(area === 'business' ? BUSINESS_FIELDS : CHANNEL_FIELDS);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !allowed.has(key))) {
    throw new Error('Campos de configuração inválidos.');
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await db.prepare('SELECT name, bot_config FROM tenants WHERE id=?1').bind(tenantId).first<{name:string;bot_config:string}>();
    if (!row) throw new Error('Negócio não encontrado.');
    let old: BotConfig;
    try { old = JSON.parse(row.bot_config) as BotConfig; } catch { old = { clinic_name: row.name }; }
    const next = { ...old };
    if (area === 'business') {
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete (next as unknown as Record<string, unknown>)[key];
        else (next as unknown as Record<string, unknown>)[key] = value;
      }
    } else {
      const specific = { ...(next.channels?.[channel] || {}) } as Record<string, unknown>;
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete specific[key]; else specific[key] = value;
      }
      next.channels = { ...next.channels, [channel]: specific };
    }
    const clinicName = next.clinic_name?.trim() || row.name;
    const result = await db.prepare(`UPDATE tenants SET bot_config=?1,name=?2,
      business_kind=COALESCE(?3,business_kind),business_sector=COALESCE(?4,business_sector),
      business_sectors=COALESCE(?5,business_sectors),training_reviewed_at=?6
      WHERE id=?7 AND bot_config=?8`)
      .bind(JSON.stringify(next), clinicName, next.business_kind ?? null,
        next.business_sector === 'both' ? 'dentistry' : next.business_sector ?? null,
        next.business_sector ?? null, isCrucialConfigComplete(next) ? new Date().toISOString() : null,
        tenantId, row.bot_config).run();
    if ((result.meta?.changes ?? 0) === 1) return next;
  }
  throw new Error('Configuração alterada por outra sessão. Tente novamente.');
}

// -----------------------------------------------------------------------------
// SUPER ADMIN (VISÃO GLOBAL DO SAAS E GESTÃO DE CLÍNICAS/USUÁRIOS)
// -----------------------------------------------------------------------------
export async function listAdminOverview(db: D1Database) {
  const {results} = await db.prepare(`SELECT t.id,t.name,t.business_kind,COALESCE(t.business_sectors,t.business_sector) AS business_sector,t.commercial_status,t.schedule_mode,
    t.trial_messages_used,t.trial_messages_limit,t.is_test,t.test_label,t.created_at,
    t.bot_config,t.phone_number_id,
    (SELECT u.name FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id LIMIT 1) AS owner_name,
    (SELECT u.email FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id LIMIT 1) AS owner_email,
    (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=t.id) AS appointments_count
    FROM tenants t WHERE t.id!='pazo-owner' ORDER BY t.created_at DESC,t.id`).all<Record<string, any>>();
  const tenants: Array<Record<string, any>> = (results || []).map(({bot_config,phone_number_id,...row}) => {
    let config = null; try {config=JSON.parse(bot_config);} catch {}
    return {...row,whatsapp_configured:isConfiguredPhoneNumberId(phone_number_id),training_complete:isCrucialConfigComplete(config)};
  });
  return {tenants,stats:{tenants_total:tenants.length,
    solo:tenants.filter(t=>t.business_kind==='solo').length,clinic:tenants.filter(t=>t.business_kind==='clinic').length,
    preparing:tenants.filter(t=>t.commercial_status==='preparing').length,trial:tenants.filter(t=>t.commercial_status==='trial').length,
    active:tenants.filter(t=>t.commercial_status==='active').length,tenants_whatsapp_connected:tenants.filter(t=>t.whatsapp_configured).length}};
}

export async function createTenantWithOptionalUser(
  db: D1Database,
  input: {
    tenantId: string;
    name: string;
    phoneNumberId?: string | null;
    wabaId?: string | null;
    accessTokenEnc?: string | null;
    active?: boolean;
    adminUser?: {
      name: string;
      email: string;
      passwordHash: string;
    };
  }
): Promise<void> {
  const effectivePhoneId = input.phoneNumberId?.trim() || `unconfigured:${input.tenantId}`;
  const initialConfig = JSON.stringify({ clinic_name: input.name });
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO tenants (id, name, phone_number_id, waba_id, access_token_enc, bot_config, active)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
      )
      .bind(
        input.tenantId,
        input.name,
        effectivePhoneId,
        input.wabaId?.trim() || null,
        input.accessTokenEnc || null,
        initialConfig,
        input.active === false ? 0 : 1
      ),
  ];

  if (input.adminUser) {
    statements.push(
      db
        .prepare(
          `INSERT INTO users (tenant_id, email, password_hash, name, role)
           VALUES (?1, ?2, ?3, ?4, 'admin')`
        )
        .bind(
          input.tenantId,
          input.adminUser.email.toLowerCase().trim(),
          input.adminUser.passwordHash,
          input.adminUser.name.trim()
        )
    );
  }

  await db.batch(statements);
}

export async function updateTenantAdminSettings(
  db: D1Database,
  tenantId: string,
  updates: {
    name?: string;
    active?: boolean;
    phoneNumberId?: string | null;
    wabaId?: string | null;
    accessTokenEnc?: string | null;
    clearToken?: boolean;
  }
): Promise<boolean> {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === "string" && updates.name.trim()) {
    sets.push(`name = ?${idx++}`);
    bindings.push(updates.name.trim());
  }
  if (typeof updates.active === "boolean") {
    sets.push(`active = ?${idx++}`);
    bindings.push(updates.active ? 1 : 0);
  }
  if (typeof updates.phoneNumberId !== "undefined") {
    const cleanPhoneId = updates.phoneNumberId?.trim();
    sets.push(`phone_number_id = ?${idx++}`);
    bindings.push(cleanPhoneId || `unconfigured:${tenantId}`);
  }
  if (typeof updates.wabaId !== "undefined") {
    sets.push(`waba_id = ?${idx++}`);
    bindings.push(updates.wabaId?.trim() || null);
  }
  if (updates.clearToken) {
    sets.push(`access_token_enc = NULL`);
  } else if (typeof updates.accessTokenEnc === "string" && updates.accessTokenEnc.trim()) {
    sets.push(`access_token_enc = ?${idx++}`);
    bindings.push(updates.accessTokenEnc.trim());
  }

  if (sets.length === 0) return false;

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(", ")} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

// -----------------------------------------------------------------------------
// CONFIGURAÇÕES DA CLÍNICA, EQUIPE INTERNA & CONEXÃO WHATSAPP (ETAPA 2)
// -----------------------------------------------------------------------------
export async function updateClinicProfile(
  db: D1Database,
  tenantId: string,
  updates: {
    name?: string;
    legalName?: string | null;
    cnpj?: string | null;
    adminPhone?: string | null;
    responsibleName?: string | null;
    contactEmail?: string | null;
  }
): Promise<boolean> {
  const existing = await db
    .prepare("SELECT id FROM tenants WHERE id = ?1")
    .bind(tenantId)
    .first<{ id: string }>();
  if (!existing) return false;

  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === "string" && updates.name.trim()) {
    const cleanName = updates.name.trim();
    sets.push(`name = ?${idx++}`);
    bindings.push(cleanName);

    // Atualiza somente a chave do nome no JSON, preservando edições de canal concorrentes.
    sets.push(`bot_config=json_set(CASE WHEN json_valid(bot_config) THEN bot_config ELSE '{}' END,'$.clinic_name',?${idx++})`);
    bindings.push(cleanName);
  }

  if (typeof updates.legalName !== "undefined") {
    sets.push(`legal_name = ?${idx++}`);
    bindings.push(updates.legalName?.trim() || null);
  }
  if (typeof updates.cnpj !== "undefined") {
    sets.push(`cnpj = ?${idx++}`);
    bindings.push(updates.cnpj?.trim() || null);
  }
  if (typeof updates.adminPhone !== "undefined") {
    sets.push(`admin_phone = ?${idx++}`);
    bindings.push(updates.adminPhone?.trim() || null);
  }
  if (typeof updates.responsibleName !== "undefined") {
    sets.push(`responsible_name = ?${idx++}`);
    bindings.push(updates.responsibleName?.trim() || null);
  }
  if (typeof updates.contactEmail !== "undefined") {
    sets.push(`contact_email = ?${idx++}`);
    bindings.push(updates.contactEmail?.trim().toLowerCase() || null);
  }

  if (sets.length === 0) return false;

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(", ")} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function isPhoneNumberIdTakenByOtherTenant(
  db: D1Database,
  phoneNumberId: string,
  currentTenantId: string
): Promise<boolean> {
  const row = await db
    .prepare("SELECT id FROM tenants WHERE phone_number_id = ?1 AND id != ?2")
    .bind(phoneNumberId.trim(), currentTenantId)
    .first<{ id: string }>();
  return Boolean(row?.id);
}

export async function updateTenantWhatsAppConnection(
  db: D1Database,
  tenantId: string,
  data: {
    phoneNumberId: string;
    wabaId?: string | null;
    accessTokenEnc?: string | null;
    waDisplayPhone?: string | null;
    waVerifiedName?: string | null;
    markConnected?: boolean;
  }
): Promise<boolean> {
  const sets: string[] = ["phone_number_id = ?1"];
  const bindings: (string | number | null)[] = [data.phoneNumberId.trim()];
  let idx = 2;

  if (typeof data.wabaId !== "undefined") {
    sets.push(`waba_id = ?${idx++}`);
    bindings.push(data.wabaId?.trim() || null);
  }
  if (typeof data.accessTokenEnc === "string" && data.accessTokenEnc.trim()) {
    sets.push(`access_token_enc = ?${idx++}`);
    bindings.push(data.accessTokenEnc.trim());
  }
  if (typeof data.waDisplayPhone !== "undefined") {
    sets.push(`wa_display_phone = ?${idx++}`);
    bindings.push(data.waDisplayPhone?.trim() || null);
  }
  if (typeof data.waVerifiedName !== "undefined") {
    sets.push(`wa_verified_name = ?${idx++}`);
    bindings.push(data.waVerifiedName?.trim() || null);
  }
  if (data.markConnected || typeof data.accessTokenEnc === "string") {
    sets.push("whatsapp_diagnosed_at = NULL");
  }
  if (data.markConnected) {
    sets.push(`wa_connected_at = datetime('now')`);
  }

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(", ")} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function disconnectTenantWhatsApp(db: D1Database, tenantId: string): Promise<boolean> {
  const placeholder = `unconfigured:${tenantId}`;
  const res = await db
    .prepare(
      `UPDATE tenants
       SET phone_number_id = ?1,
           waba_id = NULL,
           access_token_enc = NULL,
           wa_display_phone = NULL,
           wa_verified_name = NULL,
           whatsapp_diagnosed_at = NULL,
           wa_connected_at = NULL
       WHERE id = ?2`
    )
    .bind(placeholder, tenantId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

function parseTrialDate(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const raw = dateStr.trim();
  if (!raw) return null;
  let normalized = raw;
  if (!normalized.includes("T")) {
    normalized = normalized.replace(" ", "T");
  }
  if (!normalized.endsWith("Z") && !/[+-]\d{2}:?\d{2}$/.test(normalized)) {
    normalized += "Z";
  }
  const ms = new Date(normalized).getTime();
  return isNaN(ms) ? null : ms;
}

/**
 * Avalia o estado de assinatura e limites de trial de uma clínica.
 */
export function getTenantTrialInfo(tenant: Tenant): TenantTrialInfo {
  const status = (tenant.plan_status || "trial").toLowerCase();
  const used = Number(tenant.trial_messages_used ?? 0);
  const limit = Number(tenant.trial_messages_limit ?? 100);

  let daysRemaining = 0;
  let isExpired = false;

  const endMs = parseTrialDate(tenant.trial_ends_at);
  if (endMs !== null) {
    const diffMs = endMs - Date.now();
    daysRemaining = Math.max(0, Math.ceil(diffMs / 86_400_000));
    isExpired = diffMs <= 0;
  }

  let isLimitReached = status === "trial" ? used >= limit : false;

  let canSend = false;
  if (tenant.active === 0) {
    // Clínica desativada pelo administrador
    canSend = false;
  } else if (status === "active") {
    // Plano ativo / pago - sem restrições de trial
    canSend = true;
    isExpired = false;
    isLimitReached = false;
  } else if (status === "trial") {
    canSend = !isExpired && !isLimitReached;
  } else {
    // past_due, canceled ou outros status de bloqueio
    canSend = false;
    isExpired = true;
  }

  return {
    plan_status: status,
    trial_ends_at: tenant.trial_ends_at ?? null,
    trial_messages_used: used,
    trial_messages_limit: limit,
    days_remaining: daysRemaining,
    is_expired: isExpired,
    is_limit_reached: isLimitReached,
    can_send_messages: canSend,
  };
}

