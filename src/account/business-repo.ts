import { pauseChannelAiAfterStatement } from '../attendance';
import { sameAttendanceSnapshot, type attendanceSnapshot } from '../rules';
import { allRuleClosersActiveSql } from '../rules';
import { AppError } from '../shared/errors';
import type { Tenant, BotConfig } from '../shared/types';
import { tenantOfferSelect, tenantOfferFrom } from '../billing';
import {
  channelConfig,
  parseWhatsAppAccount,
  validateConfigPatch,
  whatsappAccountJsonSql,
} from '../channels';
import { summarizeDeadLetters } from '../channels';
import { isCrucialConfigComplete } from './business-rules-contract';
import { parseWorkspaceModules } from './workspace-modules';
import { healthAfterSave } from './business-profile-contract';
import { parseTenantConfig } from './access';

// Função (não constante): account e channels se importam, e o SQL só é montado no uso.
const tenantSelect = () =>
  `SELECT ${tenantOfferSelect},${whatsappAccountJsonSql('tenants.id')} AS whatsapp ${tenantOfferFrom}`;

/** Negócio com plano e conexão atual do WhatsApp, numa consulta só. */
export async function getTenantById(db: D1Database, tenantId: string): Promise<Tenant | null> {
  const row = await db
    .prepare(`${tenantSelect()} WHERE tenants.id = ?1`)
    .bind(tenantId)
    .first<Omit<Tenant, 'whatsapp'> & { whatsapp: string | null }>();
  return row && { ...row, whatsapp: parseWhatsAppAccount(row.whatsapp) };
}

export async function getTenantConfig(db: D1Database, tenantId: string): Promise<BotConfig | null> {
  const row = await db
    .prepare('SELECT bot_config FROM tenants WHERE id = ?1')
    .bind(tenantId)
    .first<{ bot_config: string }>();
  if (!row?.bot_config) return null;
  return parseTenantConfig(row.bot_config, tenantId);
}

/**
 * Peça de gravação do negócio: tira a regra apagada dos canais em `bot_config`, só se a
 * gravação anterior do mesmo lote alterou exatamente uma linha.
 */
export function unlinkChannelRuleStatement(
  db: D1Database,
  tenantId: string,
  channels: { whatsapp: boolean; instagram: boolean },
): D1PreparedStatement {
  return db
    .prepare(`UPDATE tenants SET bot_config=json_remove(bot_config,
        CASE WHEN ?2 THEN '$.channels.whatsapp.rule_id' ELSE '$.__none' END,
        CASE WHEN ?3 THEN '$.channels.instagram.rule_id' ELSE '$.__none' END)
      WHERE id=?1 AND changes()=1`)
    .bind(tenantId, Number(channels.whatsapp), Number(channels.instagram));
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
      .prepare(`SELECT name,bot_config,modules_json,
        (SELECT phone_number_id FROM whatsapp_accounts w WHERE w.tenant_id=tenants.id) AS phone_number_id
        FROM tenants WHERE id=?1`)
      .bind(tenantId)
      .first<{
        name: string;
        bot_config: string;
        modules_json: string;
        phone_number_id: string | null;
      }>();
    if (!row) throw new Error('Negócio não encontrado.');
    const old = parseTenantConfig(row.bot_config, tenantId, row.name);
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
      const statements = [
        db
          .prepare(`UPDATE tenants AS t SET bot_config=?1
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
      if (guard.pauseWhatsApp || guard.pauseInstagramId !== null)
        statements.push(
          pauseChannelAiAfterStatement(db, tenantId, {
            whatsapp: guard.pauseWhatsApp,
            instagram: guard.pauseInstagramId,
          }),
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
  whatsapp_configured: number;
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
    t.is_test,t.test_label,t.created_at,t.bot_config,
    EXISTS (SELECT 1 FROM whatsapp_accounts w WHERE w.tenant_id=t.id) AS whatsapp_configured,
    EXISTS (SELECT 1 FROM channel_accounts a WHERE a.tenant_id=t.id
      AND a.status='connected' AND a.ai_enabled=1) AS ai_enabled,
    u.name AS owner_name,u.email AS owner_email,u.commercial_status,
    (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=t.id) AS appointments_count
    FROM tenants t LEFT JOIN users u ON u.id=t.owner_user_id
    WHERE t.id!='pazo-owner' ORDER BY t.created_at DESC,t.id`)
      .all<AdminOverviewRow>(),
    summarizeDeadLetters(db),
  ]);
  const tenants = results.map(({ bot_config, whatsapp_configured, modules_json, ...row }) => {
    const config = parseTenantConfig(bot_config, row.id);
    const modules = parseWorkspaceModules({ modules_json });
    return {
      ...row,
      modules,
      whatsapp_configured: whatsapp_configured === 1,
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
