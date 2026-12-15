import {
  activePeopleCountSql,
  businessAddonsJsonSql,
  isCrucialConfigComplete,
  parseBusinessAddons,
  parseTenantConfig,
  parseWorkspaceModules,
} from '../../account';
import { attendanceSettingsJsonSql } from '../../attendance';
import { tenantOfferFrom, tenantOfferSelect } from '../../billing';
import { catalogItemsJsonSql, parseCatalogItems } from '../../catalog';
import {
  channelSettingsJsonSql,
  parseChannelSettings,
  parseWhatsAppAccount,
  summarizeDeadLetters,
  whatsappAccountJsonSql,
} from '../../channels';
import type { Tenant, TenantRow } from '../../shared/types';
import type { VerticalId } from '../../shared/vertical-contract';
import type { PresetId } from '../../shared/business-presets';
import {
  addonAttendanceSnapshotsJsonSql,
  attendanceSelectionJsonSql,
} from '../attendance/attendance-selection-repo';

const tenantSelect = () =>
  `SELECT ${tenantOfferSelect},
    ${whatsappAccountJsonSql('tenants.id')} AS whatsapp,
    ${activePeopleCountSql('tenants.id')} AS active_people_count,
    ${catalogItemsJsonSql('tenants.id')} AS catalog_json,
    ${attendanceSettingsJsonSql('tenants.id')} AS attendance_settings_snapshot,
    ${attendanceSelectionJsonSql('tenants.id', 'tenants.vertical')} AS attendance_selection_snapshot,
    ${addonAttendanceSnapshotsJsonSql('tenants.id')} AS addon_attendance_snapshots_json,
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
  addon_attendance_snapshots_json: string | null;
  addons_json: string | null;
};

function parseAddonAttendanceSnapshots(
  json: string | null,
): Partial<Record<VerticalId, Record<string, unknown>>> {
  if (!json) return {};
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    const out: Partial<Record<VerticalId, Record<string, unknown>>> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        out[key as VerticalId] = value as Record<string, unknown>;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Negócio com plano, conexão atual do WhatsApp, catálogo, canais e ferramentas, numa consulta só. */
export async function getTenantById(db: D1Database, tenantId: string): Promise<Tenant | null> {
  const row = await db
    .prepare(`${tenantSelect()} WHERE tenants.id = ?1`)
    .bind(tenantId)
    .first<RawTenantRow>();
  if (!row) return null;
  const {
    whatsapp,
    catalog_json,
    channels_json,
    addons_json,
    addon_attendance_snapshots_json,
    ...base
  } = row;
  const catalogSnapshot = catalog_json ?? '[]';
  const channelsSnapshot = channels_json ?? '[]';
  const addonsSnapshot = addons_json ?? '[]';
  return {
    ...base,
    whatsapp: parseWhatsAppAccount(whatsapp),
    catalog: parseCatalogItems(catalogSnapshot),
    catalog_snapshot: catalogSnapshot,
    account_settings: parseChannelSettings(channelsSnapshot),
    channels_snapshot: channelsSnapshot,
    addons: parseBusinessAddons(addonsSnapshot),
    addons_snapshot: addonsSnapshot,
    addon_attendance_snapshots: parseAddonAttendanceSnapshots(addon_attendance_snapshots_json),
  };
}

interface AdminOverviewRow {
  id: string;
  name: string;
  preset_id: PresetId;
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
      .prepare(`SELECT t.id,t.name,t.preset_id,t.vertical,t.niche_template,
    ${businessAddonsJsonSql('t.id')} AS addons_json,ac.schedule_mode,
    t.is_test,t.test_label,t.created_at,t.business_profile,
    ${catalogItemsJsonSql('t.id')} AS catalog_json,
    EXISTS (SELECT 1 FROM whatsapp_accounts w WHERE w.tenant_id=t.id) AS whatsapp_configured,
    EXISTS (SELECT 1 FROM channel_accounts a WHERE a.tenant_id=t.id
      AND a.status='connected' AND a.ai_enabled=1) AS ai_enabled,
    u.name AS owner_name,u.email AS owner_email,u.commercial_status,
    (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=t.id) AS appointments_count
    FROM tenants t LEFT JOIN users u ON u.id=t.owner_user_id
    LEFT JOIN agenda_config ac ON ac.tenant_id=t.id
    WHERE t.id!='pazo-owner' ORDER BY t.created_at DESC,t.id`)
      .all<AdminOverviewRow>(),
    summarizeDeadLetters(db),
  ]);
  const tenants = results.map(
    ({ business_profile, catalog_json, whatsapp_configured, addons_json, ...row }) => {
      const config = parseTenantConfig(business_profile, row.id);
      const modules = parseWorkspaceModules({
        preset_id: row.preset_id,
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
