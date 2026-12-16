// Visão global da administração da plataforma: junta negócios, prontidão e a fila de erro.
import { isCrucialConfigComplete, parseTenantConfig, parseWorkspaceModules } from '../../account';
import { parseCatalogItems } from '../../catalog';
import { summarizeDeadLetters } from '../../channels';
import type { AdminOverviewResponse } from './admin-overview-contract';
import { listAdminTenantRows } from './tenant-repo';

export async function adminOverview(db: D1Database): Promise<AdminOverviewResponse> {
  const [rows, { recent, dlq_24h, dlq_7d }] = await Promise.all([
    listAdminTenantRows(db),
    summarizeDeadLetters(db),
  ]);
  const tenants = rows.map(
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
