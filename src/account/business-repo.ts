import { attendanceSelectionJsonSql } from '../app/attendance-selection';
import { attendanceSettingsJsonSql } from '../attendance';
import { tenantOfferSelect, tenantOfferFrom } from '../billing';
import { catalogItemsJsonSql, parseCatalogItems } from '../catalog';
import {
  channelSettingsJsonSql,
  parseChannelSettings,
  parseWhatsAppAccount,
  summarizeDeadLetters,
  whatsappAccountJsonSql,
} from '../channels';
import type { BotConfig, Tenant, TenantRow } from '../shared/types';
import { parseTenantConfig } from './access';
import {
  catalogOfferings,
  teamStructureForPeople,
  validateBusinessPatch,
} from './business-profile-contract';
import { activePeopleCountSql } from './people-repo';
import { isCrucialConfigComplete } from './business-rules-contract';
import {
  businessAddonsJsonSql,
  parseBusinessAddons,
  parseWorkspaceModules,
} from './workspace-modules';

// Função (não constante): account, channels e catalog se importam, e o SQL só é montado no uso.
const tenantSelect = () =>
  `SELECT ${tenantOfferSelect},
    ${whatsappAccountJsonSql('tenants.id')} AS whatsapp,
    ${activePeopleCountSql('tenants.id')} AS active_people_count,
    ${catalogItemsJsonSql('tenants.id')} AS catalog_json,
    ${attendanceSettingsJsonSql('tenants.id')} AS attendance_settings_snapshot,
    ${attendanceSelectionJsonSql('tenants.id', 'tenants.vertical')} AS attendance_selection_snapshot,
    ${channelSettingsJsonSql('tenants.id')} AS channels_json,
    ${businessAddonsJsonSql('tenants.id')} AS addons_json
    ${tenantOfferFrom}`;

type RawTenantRow = TenantRow & {
  whatsapp: string | null;
  active_people_count: number;
  catalog_json: string | null;
  channels_json: string | null;
  attendance_settings_snapshot: string | null;
  attendance_selection_snapshot: string | null;
  addons_json: string | null;
};

/** Negócio com plano, conexão atual do WhatsApp, catálogo, canais e ferramentas, numa consulta só. */
export async function getTenantById(db: D1Database, tenantId: string): Promise<Tenant | null> {
  const row = await db
    .prepare(`${tenantSelect()} WHERE tenants.id = ?1`)
    .bind(tenantId)
    .first<RawTenantRow>();
  if (!row) return null;
  const { whatsapp, catalog_json, channels_json, addons_json, ...base } = row;
  const catalogSnapshot = catalog_json ?? '[]';
  const channelsSnapshot = channels_json ?? '[]';
  const addonsSnapshot = addons_json ?? '[]';
  return {
    ...base,
    whatsapp: parseWhatsAppAccount(whatsapp),
    catalog: parseCatalogItems(catalogSnapshot),
    catalog_snapshot: catalogSnapshot,
    channels: parseChannelSettings(channelsSnapshot),
    channels_snapshot: channelsSnapshot,
    addons: parseBusinessAddons(addonsSnapshot),
    addons_snapshot: addonsSnapshot,
  };
}

/** Nome no painel e módulo de saúde, salvos junto com a página Configurações. */
export interface BusinessWorkspacePatch {
  name?: string;
  health?: boolean;
}

export async function patchTenantConfig(
  db: D1Database,
  tenantId: string,
  patch: Record<string, unknown>,
  workspace: BusinessWorkspacePatch = {},
): Promise<BotConfig> {
  validateBusinessPatch(patch);
  if (
    workspace.name !== undefined &&
    (workspace.name.trim().length < 2 || workspace.name.trim().length > 120)
  )
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await db
      .prepare(`SELECT name,business_profile,niche_template,vertical,
        ${activePeopleCountSql('tenants.id')} AS active_people_count,
        ${catalogItemsJsonSql('tenants.id')} AS catalog_json FROM tenants WHERE id=?1`)
      .bind(tenantId)
      .first<{
        name: string;
        business_profile: string;
        niche_template: string | null;
        vertical: string;
        active_people_count: number;
        catalog_json: string | null;
      }>();
    if (!row) throw new Error('Negócio não encontrado.');
    const old = parseTenantConfig(row.business_profile, tenantId, row.name);
    const next = { ...old };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete (next as unknown as Record<string, unknown>)[key];
      else (next as unknown as Record<string, unknown>)[key] = value;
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
    const canOfferServices = row.vertical !== 'store';
    const nextNiche =
      workspace.health === true && canOfferServices
        ? 'health_clinic'
        : workspace.health === false && row.niche_template === 'health_clinic'
          ? null
          : row.niche_template;
    const result = await db
      .prepare(`UPDATE tenants SET business_profile=?1,niche_template=?5,name=COALESCE(?6,name)
      WHERE id=?2 AND business_profile=?3 AND niche_template IS ?4`)
      .bind(
        JSON.stringify(next),
        tenantId,
        row.business_profile,
        row.niche_template,
        nextNiche,
        workspace.name?.trim() ?? null,
      )
      .run();
    if ((result.meta?.changes ?? 0) === 1)
      return {
        ...next,
        offerings: catalogOfferings(parseCatalogItems(row.catalog_json)),
        team_structure: teamStructureForPeople(row.active_people_count),
      };
  }
  throw new Error('Configuração alterada por outra sessão. Tente novamente.');
}

// -----------------------------------------------------------------------------
// SUPER ADMIN (VISÃO GLOBAL DO SAAS E GESTÃO DE NEGÓCIOS/USUÁRIOS)
// -----------------------------------------------------------------------------
interface AdminOverviewRow {
  id: string;
  name: string;
  vertical: string;
  niche_template: string | null;
  addons_json: string | null;
  schedule_mode: string | null;
  is_test: number;
  test_label: string | null;
  created_at: string;
  business_profile: string;
  catalog_json: string | null;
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
      .prepare(`SELECT t.id,t.name,t.vertical,t.niche_template,
    ${businessAddonsJsonSql('t.id')} AS addons_json,aa.schedule_mode,
    t.is_test,t.test_label,t.created_at,t.business_profile,
    ${catalogItemsJsonSql('t.id')} AS catalog_json,
    EXISTS (SELECT 1 FROM whatsapp_accounts w WHERE w.tenant_id=t.id) AS whatsapp_configured,
    EXISTS (SELECT 1 FROM channel_accounts a WHERE a.tenant_id=t.id
      AND a.status='connected' AND a.ai_enabled=1) AS ai_enabled,
    u.name AS owner_name,u.email AS owner_email,u.commercial_status,
    (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=t.id) AS appointments_count
    FROM tenants t LEFT JOIN users u ON u.id=t.owner_user_id
    LEFT JOIN agenda_attendance aa ON aa.tenant_id=t.id
    WHERE t.id!='pazo-owner' ORDER BY t.created_at DESC,t.id`)
      .all<AdminOverviewRow>(),
    summarizeDeadLetters(db),
  ]);
  const tenants = results.map(
    ({ business_profile, catalog_json, whatsapp_configured, addons_json, ...row }) => {
      const config = parseTenantConfig(business_profile, row.id);
      const modules = parseWorkspaceModules({
        vertical: row.vertical,
        niche_template: row.niche_template,
        addons_json,
      });
      const catalog = parseCatalogItems(catalog_json);
      return {
        ...row,
        modules,
        whatsapp_configured: whatsapp_configured === 1,
        training_complete: isCrucialConfigComplete(config, modules, catalog),
      };
    },
  );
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

    // Atualiza somente a chave do nome no JSON do perfil do negócio.
    sets.push(
      `business_profile=json_set(CASE WHEN json_valid(business_profile) THEN business_profile ELSE '{}' END,'$.business_name',?${idx++})`,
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
