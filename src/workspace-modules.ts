export const businessNiches = {
  general: 'Geral',
  dentistry: 'Odontologia',
  aesthetics: 'Estética',
  health: 'Saúde',
  local_service: 'Serviços locais',
  sales_infoproduct: 'Vendas e infoprodutos',
  real_estate: 'Imóveis',
  law: 'Advocacia',
} as const;

export type BusinessNiche = keyof typeof businessNiches;

export const defaultWorkspaceModules = {
  agenda: true,
  crm: true,
  followup: false,
  tracking: true,
};

export type WorkspaceModules = typeof defaultWorkspaceModules;

export function isHealthNiche(niche: unknown): boolean {
  return niche === 'dentistry' || niche === 'aesthetics' || niche === 'health';
}

export function isBusinessNiche(value: unknown): value is BusinessNiche {
  return typeof value === 'string' && Object.hasOwn(businessNiches, value);
}

export function validModulePatch(value: unknown): value is Partial<WorkspaceModules> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([key, enabled]) => Object.hasOwn(defaultWorkspaceModules, key) && typeof enabled === 'boolean');
}

export function parseWorkspaceModules(tenant: { modules_json?: string | null }): WorkspaceModules {
  try {
    const modules: unknown = JSON.parse(tenant.modules_json || '{}');
    if (validModulePatch(modules)) return { ...defaultWorkspaceModules, ...modules };
  } catch {}
  return { ...defaultWorkspaceModules };
}
