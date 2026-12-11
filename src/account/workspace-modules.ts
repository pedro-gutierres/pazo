import { businessVerticals, type PresetId } from '../shared/business-presets';
import { type GrowthAddonId, isGrowthAddonId } from '../shared/vertical-contract';
import { resolveNichePack } from '../shared/niche-packs';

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

/**
 * Tipo do negócio (modelo, nicho e ferramentas) como JSON, para as gravações que conferem se
 * nada mudou. O `json()` em volta da lista é obrigatório: sem ele, o resultado de uma
 * subconsulta vira lista aninhada numa versão do SQLite (a do D1) e texto em outra, e a
 * comparação com `businessKindSnapshot` falha sempre na produção.
 */
export function businessKindJsonSql(alias: string) {
  return `json_array(${alias}.vertical,${alias}.niche_template,json(${businessAddonsJsonSql(`${alias}.id`)}))`;
}

/** O mesmo valor de `businessKindJsonSql`, montado a partir do negócio já carregado. */
export function businessKindSnapshot(tenant: {
  vertical: string;
  niche_template?: string | null;
  addons_snapshot?: string;
}): string {
  let addons: unknown = [];
  try {
    addons = JSON.parse(tenant.addons_snapshot || '[]');
  } catch {
    addons = [];
  }
  return JSON.stringify([tenant.vertical, tenant.niche_template ?? null, addons]);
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
  preset_id: PresetId;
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
    health:
      tenant.niche_template === 'health_clinic' ||
      // Negócio antigo pode chegar sem modelo: sem modelo, não há ramo.
      (Boolean(tenant.preset_id) &&
        resolveNichePack(tenant.preset_id, tenant.niche_template ?? null).health),
  };
}
