// Acessos que se dá a outra pessoa na conta. Roda no Worker e no painel.

export const TEAM_ROLES = ['viewer', 'admin'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
export type WorkspaceRole = 'owner' | TeamRole;

/** Como o acesso aparece ao lado do nome de quem já o tem. */
export const TEAM_ROLE_LABELS: Record<TeamRole, string> = {
  viewer: 'Só acompanha',
  admin: 'Cuida do negócio',
};

/** Como o acesso aparece na hora de escolher. */
export const TEAM_ROLE_CHOICES: Record<TeamRole, { label: string; hint: string }> = {
  viewer: {
    label: 'Só acompanhar',
    hint: 'Vê conversas, números e o dia a dia. Não muda nada.',
  },
  admin: {
    label: 'Cuidar do negócio',
    hint: 'Responde, muda preços e horários e mexe nas conexões. Não convida pessoas nem vê a cobrança.',
  },
};

export const isTeamRole = (value: unknown): value is TeamRole =>
  TEAM_ROLES.some((role) => role === value);

/** Tela em que a pessoa entra no endereço da equipe; `null` é Meus negócios, de quem gerencia. */
export function teamEntryTab(role: WorkspaceRole | null | undefined) {
  return role === 'viewer' ? 'inicio' : null;
}
