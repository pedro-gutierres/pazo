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

export function parseWorkspaceIdArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [];
  } catch {
    return [];
  }
}
