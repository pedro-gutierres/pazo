// Fonte única de autorização para equipes no nível da conta e portais por subdomínio.
import type { AccountTeamRecord, Tenant, WorkspaceRole } from '../shared/types';
import type { RequestPortalContext } from './portal-host';
import { accountOverviewPath } from '../shared/dashboard-navigation';
import { findSoleOwnedWorkspaceSlug } from './workspaces-repo';
import {
  findFirstOwnedWorkspaceIdentifier,
  findFirstTeamAccessibleWorkspaceIdentifier,
  findTeamMemberRole,
  findTeamMemberWorkspaceRole,
  teamMemberHasWorkspaceSql,
} from './team-access-repo';

export { teamMemberHasWorkspaceSql };

export async function resolveUserTeamRole(
  db: D1Database,
  team: Pick<AccountTeamRecord, 'id' | 'owner_user_id'>,
  userId: number,
): Promise<WorkspaceRole | null> {
  if (team.owner_user_id === userId) return 'owner';
  return findTeamMemberRole(db, team.id, userId);
}

export async function resolveWorkspaceRole(
  db: D1Database,
  tenant: Pick<Tenant, 'id' | 'owner_user_id'>,
  userId: number,
  portal?: RequestPortalContext,
): Promise<WorkspaceRole | null> {
  if (portal?.kind === 'unknown_subdomain') return null;
  if (portal?.kind === 'team') {
    if (tenant.owner_user_id !== portal.team.owner_user_id) return null;
    if (tenant.owner_user_id === userId) return 'owner';
    return findTeamMemberWorkspaceRole(db, portal.team.id, userId, tenant.id);
  }
  return tenant.owner_user_id === userId ? 'owner' : null;
}

export async function findFirstAccessibleWorkspaceSlugInTeam(
  db: D1Database,
  team: Pick<AccountTeamRecord, 'id' | 'owner_user_id'>,
  userId: number,
): Promise<string | null> {
  if (team.owner_user_id === userId) {
    const row = await findFirstOwnedWorkspaceIdentifier(db, userId);
    return row ? row.slug || row.id : null;
  }
  const row = await findFirstTeamAccessibleWorkspaceIdentifier(
    db,
    team.owner_user_id,
    userId,
    team.id,
  );
  return row ? row.slug || row.id : null;
}

export async function resolvePortalLandingPath(
  db: D1Database,
  user: { id: number; slug?: string },
  portal: RequestPortalContext,
): Promise<string> {
  if (portal.kind !== 'team') {
    // Com um negócio só, o titular entra direto nele; a Conta fica a um clique.
    const sole = user.slug ? await findSoleOwnedWorkspaceSlug(db, user.id) : null;
    return sole && user.slug
      ? `/${encodeURIComponent(user.slug)}/${encodeURIComponent(sole)}`
      : accountOverviewPath(user.slug);
  }
  const teamRole = await resolveUserTeamRole(db, portal.team, user.id);
  if (teamRole === 'member') {
    const wsSlug = await findFirstAccessibleWorkspaceSlugInTeam(db, portal.team, user.id);
    if (wsSlug && user.slug) {
      return `/${encodeURIComponent(user.slug)}/${encodeURIComponent(wsSlug)}#conversas`;
    }
  }
  return accountOverviewPath(user.slug);
}
