// Fonte única de autorização para equipes no nível da conta e portais por subdomínio.
import type { AccountTeamRecord, Tenant, TeamRole, WorkspaceRole } from '../shared/types';
import type { RequestPortalContext } from './portal-host';
import { accountOverviewPath } from '../shared/dashboard-navigation';

export function teamMemberHasWorkspaceSql(
  tenantAlias: string,
  userIdParam: string,
  rolesSql?: string,
  teamIdParam?: string,
): string {
  const roleClause = rolesSql ? `AND tm.role IN (${rolesSql})` : '';
  const teamClause = teamIdParam ? `AND tm.team_id = ${teamIdParam}` : '';
  return `EXISTS (
    SELECT 1 FROM team_members tm
    JOIN account_teams at ON at.id = tm.team_id
    WHERE at.owner_user_id = ${tenantAlias}.owner_user_id
      AND tm.user_id = ${userIdParam}
      ${roleClause}
      ${teamClause}
      AND (tm.all_workspaces = 1 OR EXISTS (
        SELECT 1 FROM team_member_workspaces tmw
        WHERE tmw.team_member_id = tm.id AND tmw.workspace_id = ${tenantAlias}.id
      ))
  )`;
}

export async function resolveUserTeamRole(
  db: D1Database,
  team: Pick<AccountTeamRecord, 'id' | 'owner_user_id'>,
  userId: number,
): Promise<WorkspaceRole | null> {
  if (team.owner_user_id === userId) return 'owner';
  const row = await db
    .prepare('SELECT role FROM team_members WHERE team_id = ?1 AND user_id = ?2')
    .bind(team.id, userId)
    .first<{ role: TeamRole }>();
  return row?.role ?? null;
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
    const row = await db
      .prepare(`
        SELECT tm.role FROM team_members tm
        WHERE tm.team_id = ?1 AND tm.user_id = ?2
          AND (tm.all_workspaces = 1 OR EXISTS (
            SELECT 1 FROM team_member_workspaces tmw
            WHERE tmw.team_member_id = tm.id AND tmw.workspace_id = ?3
          ))
      `)
      .bind(portal.team.id, userId, tenant.id)
      .first<{ role: TeamRole }>();
    return row?.role ?? null;
  }
  return tenant.owner_user_id === userId ? 'owner' : null;
}

export async function findFirstAccessibleWorkspaceSlugInTeam(
  db: D1Database,
  team: Pick<AccountTeamRecord, 'id' | 'owner_user_id'>,
  userId: number,
): Promise<string | null> {
  if (team.owner_user_id === userId) {
    const row = await db
      .prepare(
        'SELECT id, slug FROM tenants WHERE owner_user_id = ?1 AND active = 1 ORDER BY created_at ASC, id LIMIT 1',
      )
      .bind(userId)
      .first<{ id: string; slug: string | null }>();
    return row ? row.slug || row.id : null;
  }
  const row = await db
    .prepare(`
      SELECT t.id, t.slug FROM tenants t
      WHERE t.owner_user_id = ?1 AND t.active = 1
        AND ${teamMemberHasWorkspaceSql('t', '?2', undefined, '?3')}
      ORDER BY t.created_at ASC, t.id LIMIT 1
    `)
    .bind(team.owner_user_id, userId, team.id)
    .first<{ id: string; slug: string | null }>();
  return row ? row.slug || row.id : null;
}

export async function resolvePortalLandingPath(
  db: D1Database,
  user: { id: number; slug?: string },
  portal: RequestPortalContext,
): Promise<string> {
  if (portal.kind !== 'team') {
    return accountOverviewPath(user.slug);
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
