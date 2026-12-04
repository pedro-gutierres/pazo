import { AppError } from '../shared/errors';
import type { TeamRole } from '../shared/types';

export class TeamError extends AppError {
  constructor(
    message: string,
    status = 400,
    code?: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(status, code || undefined, message);
  }
}

export function teamRoleLabel(role: TeamRole): string {
  return role === 'admin' ? 'Gestor' : 'Atendente';
}
