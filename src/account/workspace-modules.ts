import { businessVerticals } from '../shared/business-presets';
import { isGrowthAddonId, type GrowthAddonId, type VerticalId } from '../shared/vertical-contract';

export const defaultWorkspaceModules = {
  agenda: true,
  crm: true,
  followup: false,
  tracking: true,
  health: false,
};

export type WorkspaceModules = typeof defaultWorkspaceModules;

export function isHealthModule(modules: WorkspaceModules): boolean {
  return modules.health === true;
}

export function validModulePatch(value: unknown): value is Partial<WorkspaceModules> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([key, enabled]) =>
        Object.hasOwn(defaultWorkspaceModules, key) && typeof enabled === 'boolean',
    )
  );
}

/** Subconsulta JSON ordenada das ferramentas ligadas em `business_addons`. */
export function businessAddonsJsonSql(tenantExpr: string) {
  return `(SELECT coalesce(json_group_array(a.addon ORDER BY a.addon),'[]') FROM business_addons a WHERE a.tenant_id=${tenantExpr})`;
}

export function parseBusinessAddons(raw: unknown): GrowthAddonId[] {
  if (Array.isArray(raw)) return raw.filter(isGrowthAddonId);
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isGrowthAddonId) : [];
  } catch {
    return [];
  }
}

export function parseWorkspaceModules(tenant: {
  preset_id?: string | null;
  vertical?: VerticalId | string | null;
  niche_template?: string | null;
  addons?: readonly GrowthAddonId[] | null;
  addons_json?: string | null;
}): WorkspaceModules {
  const verticals = businessVerticals(tenant);
  const vertical = verticals[0];
  const addons = tenant.addons ?? parseBusinessAddons(tenant.addons_json);
  return {
    agenda: verticals.includes('agenda'),
    crm: vertical === 'consultive' || addons.includes('crm'),
    followup: addons.includes('followup'),
    tracking: addons.includes('tracking'),
    health: tenant.niche_template === 'health_clinic',
  };
}
