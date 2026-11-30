import type { TeamRole } from '../shared/types';

export class TeamError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    public readonly code?: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'TeamError';
  }
}

export function teamRoleLabel(role: TeamRole): string {
  return role === 'admin' ? 'Gestor' : 'Atendente';
}
