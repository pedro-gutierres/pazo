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

export function parseWorkspaceModules(tenant: { modules_json?: string | null }): WorkspaceModules {
  try {
    const modules: unknown = JSON.parse(tenant.modules_json || '{}');
    if (validModulePatch(modules)) return { ...defaultWorkspaceModules, ...modules };
  } catch {}
  return { ...defaultWorkspaceModules };
}
