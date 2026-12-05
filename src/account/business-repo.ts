import { sameAttendanceSnapshot, type attendanceSnapshot } from '../rules/changes';
import { allRuleClosersActiveSql } from '../rules/repository';
import { AppError } from '../shared/errors';
import type { Tenant, BotConfig } from '../shared/types';
import { tenantOfferSelect, tenantOfferFrom } from '../billing/plans';
import { channelConfig, validateConfigPatch } from '../channels/core/config';
import { summarizeDeadLetters } from '../channels/core/dead-letters';
import { isCrucialConfigComplete } from '../shared/business-rules';
import { parseWorkspaceModules } from './workspace-modules';
import { healthAfterSave } from './business-profile-contract';

export async function getTenantByPhoneNumberId(
  db: D1Database,
  phoneNumberId: string,
): Promise<Tenant | null> {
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
  return Boolean(trimmed && !trimmed.startsWith('unconfigured:'));
}

export async function getTenantConfig(db: D1Database, tenantId: string): Promise<BotConfig | null> {
  const row = await db
    .prepare('SELECT bot_config FROM tenants WHERE id = ?1')
    .bind(tenantId)
    .first<{ bot_config: string }>();
  if (!row?.bot_config) return null;
  try {
    return JSON.parse(row.bot_config) as BotConfig;
  } catch {
    return null;
  }
}

export interface ChannelConfigGuard {
  snapshot: ReturnType<typeof attendanceSnapshot>;
  ruleId: string | null;
  ruleVersion: string | null;
  closersActive: boolean;
  pauseWhatsApp: boolean;
  pauseInstagramId: number | null;
}

export class ConfigChangedError extends AppError {
  constructor() {
    super(409, undefined, 'A configuração ou a regra mudou. Revise a seleção antes de salvar.');
  }
}

/** Nome no painel e módulo de saúde, salvos junto com a página Configurações. */
export interface BusinessWorkspacePatch {
  name?: string;
  health?: boolean;
}

export async function patchTenantConfig(
  db: D1Database,
  tenantId: string,
  area: 'business' | 'channel',
  patch: Record<string, unknown>,
  channel = 'whatsapp',
  guard?: ChannelConfigGuard,
  workspace: BusinessWorkspacePatch = {},
): Promise<BotConfig> {
  validateConfigPatch(patch, area);
  if (
    workspace.name !== undefined &&
    (workspace.name.trim().length < 2 || workspace.name.trim().length > 120)
  )
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await db
      .prepare('SELECT name, bot_config, modules_json, phone_number_id FROM tenants WHERE id=?1')
      .bind(tenantId)
      .first<{ name: string; bot_config: string; modules_json: string; phone_number_id: string }>();
    if (!row) throw new Error('Negócio não encontrado.');
    let old: BotConfig;
    try {
      old = JSON.parse(row.bot_config) as BotConfig;
    } catch {
      old = { business_name: row.name };
    }
    const next = { ...old };
    if (area === 'business') {
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete (next as unknown as Record<string, unknown>)[key];
        else (next as unknown as Record<string, unknown>)[key] = value;
      }
    } else {
      const settings = channelConfig(old, channel);
      const ruleId =
        patch.rule_id === undefined ? settings.rule_id : (patch.rule_id as string | null);
      const allow = patch.allow_catalog_actions ?? settings.allow_catalog_actions;
      const typingPhone =
        channel === 'whatsapp' &&
        (patch.typing_indicator === true
          ? row.phone_number_id
          : patch.typing_indicator === false
            ? null
            : old.channels?.whatsapp?.typing_indicator_phone_id);
      next.channels = {
        ...next.channels,
        [channel]: {
          ...(ruleId ? { rule_id: ruleId } : {}),
          ...(allow ? { allow_catalog_actions: true } : {}),
          ...(typingPhone ? { typing_indicator_phone_id: typingPhone } : {}),
        },
      };
    }
    if (
      patch.business_name !== undefined &&
      patch.business_name !== null &&
      (typeof patch.business_name !== 'string' ||
        patch.business_name.trim().length < 2 ||
        patch.business_name.trim().length > 120)
    ) {
      throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
    }
    const businessName =
      typeof next.business_name === 'string' && next.business_name.trim()
        ? next.business_name.trim()
        : row.name;
    next.business_name = businessName;
    if (guard) {
      const pause = guard.pauseWhatsApp
        ? ',whatsapp_ai_enabled=0,whatsapp_ai_version=whatsapp_ai_version+1'
        : '';
      const statements = [
        db
          .prepare(`UPDATE tenants AS t SET bot_config=?1${pause}
        WHERE t.id=?2 AND (?3 IS NULL OR EXISTS (
          SELECT 1 FROM rules r WHERE r.tenant_id=?2 AND r.id=?3 AND r.updated_at=?4
          AND (?5=0 OR ${allRuleClosersActiveSql('r.steps_json', '?2')})))
        AND ${sameAttendanceSnapshot(6)}`)
          .bind(
            JSON.stringify(next),
            tenantId,
            guard.ruleId,
            guard.ruleVersion,
            +guard.closersActive,
            ...guard.snapshot,
          ),
      ];
      if (guard.pauseInstagramId !== null)
        statements.push(
          db
            .prepare(`UPDATE channel_accounts
        SET ai_enabled=0,ai_version=ai_version+1 WHERE id=?1 AND tenant_id=?2 AND changes()=1`)
            .bind(guard.pauseInstagramId, tenantId),
        );
      const [result] = await db.batch(statements);
      if (!result?.meta.changes) throw new ConfigChangedError();
      return next;
    }
    let modulesJson = row.modules_json;
    if (
      area === 'business' &&
      (workspace.health !== undefined || Object.hasOwn(patch, 'offerings'))
    ) {
      // Saúde só vale para quem oferece serviços; sem serviços, o módulo desliga.
      const modules = parseWorkspaceModules({ modules_json: row.modules_json });
      const health = healthAfterSave(next, workspace.health, modules.health === true);
      if (health !== modules.health) modulesJson = JSON.stringify({ ...modules, health });
    }
    const result = await db
      .prepare(`UPDATE tenants SET bot_config=?1,modules_json=?5,name=COALESCE(?6,name)
      WHERE id=?2 AND bot_config=?3 AND modules_json=?4`)
      .bind(
        JSON.stringify(next),
        tenantId,
        row.bot_config,
        row.modules_json,
        modulesJson,
        workspace.name?.trim() ?? null,
      )
      .run();
    if ((result.meta?.changes ?? 0) === 1) return next;
  }
  throw new Error('Configuração alterada por outra sessão. Tente novamente.');
}

// -----------------------------------------------------------------------------
// SUPER ADMIN (VISÃO GLOBAL DO SAAS E GESTÃO DE NEGÓCIOS/USUÁRIOS)
// -----------------------------------------------------------------------------
interface AdminOverviewRow {
  id: string;
  name: string;
  modules_json: string | null;
  schedule_mode: string | null;
  is_test: number;
  test_label: string | null;
  created_at: string;
  bot_config: string;
  phone_number_id: string | null;
  ai_enabled: number;
  owner_name: string | null;
  owner_email: string | null;
  commercial_status: string | null;
  appointments_count: number;
}

export async function listAdminOverview(db: D1Database) {
  const [{ results }, { recent, dlq_24h, dlq_7d }] = await Promise.all([
    db
      .prepare(`SELECT t.id,t.name,t.modules_json,t.schedule_mode,
    t.is_test,t.test_label,t.created_at,t.bot_config,t.phone_number_id,
    (t.whatsapp_ai_enabled=1 OR EXISTS (SELECT 1 FROM channel_accounts a WHERE a.tenant_id=t.id
      AND a.channel='instagram' AND a.status='connected' AND a.ai_enabled=1)) AS ai_enabled,
    u.name AS owner_name,u.email AS owner_email,u.commercial_status,
    (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=t.id) AS appointments_count
    FROM tenants t LEFT JOIN users u ON u.id=t.owner_user_id
    WHERE t.id!='pazo-owner' ORDER BY t.created_at DESC,t.id`)
      .all<AdminOverviewRow>(),
    summarizeDeadLetters(db),
  ]);
  const tenants = results.map(({ bot_config, phone_number_id, modules_json, ...row }) => {
    let config: BotConfig | null = null;
    try {
      config = JSON.parse(bot_config) as BotConfig;
    } catch {}
    const modules = parseWorkspaceModules({ modules_json });
    return {
      ...row,
      modules,
      whatsapp_configured: isConfiguredPhoneNumberId(phone_number_id),
      training_complete: isCrucialConfigComplete(config, modules),
    };
  });
  return {
    tenants,
    dead_letters: recent,
    stats: {
      dlq_24h,
      dlq_7d,
      tenants_total: tenants.length,
      preparing: tenants.filter((t) => !t.ai_enabled).length,
      active: tenants.filter((t) => t.commercial_status === 'active').length,
      tenants_whatsapp_connected: tenants.filter((t) => t.whatsapp_configured).length,
    },
  };
}

export async function updateBusinessProfile(
  db: D1Database,
  tenantId: string,
  updates: {
    name?: string;
    legalName?: string | null;
    cnpj?: string | null;
    adminPhone?: string | null;
    responsibleName?: string | null;
    contactEmail?: string | null;
  },
): Promise<boolean> {
  const existing = await db
    .prepare('SELECT id FROM tenants WHERE id = ?1')
    .bind(tenantId)
    .first<{ id: string }>();
  if (!existing) return false;

  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === 'string' && updates.name.trim()) {
    const cleanName = updates.name.trim();
    sets.push(`name = ?${idx++}`);
    bindings.push(cleanName);

    // Atualiza somente a chave do nome no JSON, preservando edições de canal concorrentes.
    sets.push(
      `bot_config=json_set(CASE WHEN json_valid(bot_config) THEN bot_config ELSE '{}' END,'$.business_name',?${idx++})`,
    );
    bindings.push(cleanName);
  }

  if (typeof updates.legalName !== 'undefined') {
    sets.push(`legal_name = ?${idx++}`);
    bindings.push(updates.legalName?.trim() || null);
  }
  if (typeof updates.cnpj !== 'undefined') {
    sets.push(`cnpj = ?${idx++}`);
    bindings.push(updates.cnpj?.trim() || null);
  }
  if (typeof updates.adminPhone !== 'undefined') {
    sets.push(`admin_phone = ?${idx++}`);
    bindings.push(updates.adminPhone?.trim() || null);
  }
  if (typeof updates.responsibleName !== 'undefined') {
    sets.push(`responsible_name = ?${idx++}`);
    bindings.push(updates.responsibleName?.trim() || null);
  }
  if (typeof updates.contactEmail !== 'undefined') {
    sets.push(`contact_email = ?${idx++}`);
    bindings.push(updates.contactEmail?.trim().toLowerCase() || null);
  }

  if (sets.length === 0) return false;

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(', ')} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function isPhoneNumberIdTakenByOtherTenant(
  db: D1Database,
  phoneNumberId: string,
  currentTenantId: string,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT id FROM tenants WHERE phone_number_id = ?1 AND id != ?2')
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
    healthError?: string;
  },
): Promise<boolean> {
  const sets: string[] = ['phone_number_id = ?1'];
  const bindings: (string | number | null)[] = [data.phoneNumberId.trim()];
  let idx = 2;

  if (typeof data.wabaId !== 'undefined') {
    sets.push(`waba_id = ?${idx++}`);
    bindings.push(data.wabaId?.trim() || null);
  }
  if (typeof data.accessTokenEnc === 'string' && data.accessTokenEnc.trim()) {
    sets.push(`access_token_enc = ?${idx++}`);
    bindings.push(data.accessTokenEnc.trim());
  }
  if (typeof data.waDisplayPhone !== 'undefined') {
    sets.push(`wa_display_phone = ?${idx++}`);
    bindings.push(data.waDisplayPhone?.trim() || null);
  }
  if (typeof data.waVerifiedName !== 'undefined') {
    sets.push(`wa_verified_name = ?${idx++}`);
    bindings.push(data.waVerifiedName?.trim() || null);
  }
  if (data.markConnected || typeof data.accessTokenEnc === 'string') {
    sets.push('whatsapp_diagnosed_at = NULL');
  }
  if (data.markConnected) {
    sets.push(`wa_connected_at=datetime('now'), wa_health_status=?${idx++}, wa_health_error=?${idx++},
      wa_health_updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), wa_alert_sent_at=NULL, wa_health_failures=0`);
    bindings.push(data.healthError ? 'error' : 'connected', data.healthError ?? null);
  }

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(', ')} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function disconnectTenantWhatsApp(db: D1Database, tenantId: string): Promise<boolean> {
  const placeholder = `unconfigured:${tenantId}`;
  const disconnect = db
    .prepare(
      `UPDATE tenants
       SET phone_number_id = ?1,
           waba_id = NULL,
           access_token_enc = NULL,
           wa_display_phone = NULL,
           wa_verified_name = NULL,
           whatsapp_diagnosed_at = NULL,
           wa_connected_at = NULL,
           wa_connection_generation = wa_connection_generation + 1,
           wa_connection_mode = NULL,
           wa_registration_pin_enc = NULL,
           wa_health_status='disconnected', wa_health_error='manual_disconnect', wa_health_failures=0,
           wa_health_updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ?2 AND phone_number_id<>?1`,
    )
    .bind(placeholder, tenantId);
  const [result] = await db.batch([
    disconnect,
    db.prepare('DELETE FROM whatsapp_signup_attempts WHERE tenant_id=?1').bind(tenantId),
    db
      .prepare(`UPDATE whatsapp_sync SET status='canceled',updated_at=?2 WHERE tenant_id=?1
      AND status IN ('pending','requesting','syncing')`)
      .bind(tenantId, Date.now()),
  ]);
  return (result?.meta?.changes ?? 0) > 0;
}
