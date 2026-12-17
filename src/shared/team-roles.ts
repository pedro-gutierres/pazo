// Acessos que se dá a outra pessoa na conta. Roda no Worker e no painel.

export const TEAM_ROLES = ['viewer', 'member', 'admin'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
export type WorkspaceRole = 'owner' | TeamRole;

export const TEAM_ROLE_LABELS: Record<TeamRole, string> = {
  viewer: 'Cliente',
  member: 'Atendente',
  admin: 'Gestor',
};

export const isTeamRole = (value: unknown): value is TeamRole =>
  TEAM_ROLES.some((role) => role === value);

/** Tela em que a pessoa entra no endereço da equipe; `null` é Meus negócios, de quem gerencia. */
export function teamEntryTab(role: WorkspaceRole | null | undefined) {
  if (role === 'viewer') return 'inicio';
  return role === 'member' ? 'conversas' : null;
}

export const TEAM_ENTRY_LABELS = { inicio: 'Início', conversas: 'Conversas' } as const;
