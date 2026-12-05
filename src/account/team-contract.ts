import * as v from 'valibot';
import type {
  AccountTeamRecord,
  TeamInviteSummary,
  TeamMemberSummary,
  WorkspaceSummary,
} from '../shared/types';

// Corpos das rotas de Equipe. Roda no painel e no Worker: não importe nada que dependa do Worker.

const optionalText = v.optional(v.string());

export const teamPortalBody = v.object({
  name: optionalText,
  slug: optionalText,
  confirmSlugChange: v.optional(v.boolean()),
});
export type TeamPortalInput = v.InferOutput<typeof teamPortalBody>;

export const teamMemberBody = v.object({
  role: optionalText,
  all_workspaces: v.optional(v.boolean()),
  workspace_ids: v.optional(v.array(v.string())),
});
export type TeamMemberInput = v.InferOutput<typeof teamMemberBody>;

export const teamInviteBody = v.object({
  ...teamMemberBody.entries,
  name: optionalText,
  email: optionalText,
});
export type TeamInviteInput = v.InferOutput<typeof teamInviteBody>;

export const teamInviteAcceptBody = v.object({ password: optionalText, name: optionalText });
export type TeamInviteAcceptInput = v.InferOutput<typeof teamInviteAcceptBody>;

export function slugifyTeamName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export interface TeamDetailsResponse {
  team: AccountTeamRecord | null;
  portalUrl: string | null;
  baseDomain: string;
  members: TeamMemberSummary[];
  invites: Array<TeamInviteSummary & { expired?: boolean }>;
  workspaces: Array<Pick<WorkspaceSummary, 'id' | 'slug' | 'name' | 'created_at'>>;
}

export interface TeamSlugAvailabilityResponse {
  available: boolean;
  slug: string;
  error?: string;
}
