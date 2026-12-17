import type { AccountTeamRecord, TeamRole } from '../shared/types';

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

export async function findAccountTeamBySlug(
  db: D1Database,
  slug: string,
): Promise<AccountTeamRecord | null> {
  return db
    .prepare(
      'SELECT id, owner_user_id, name, slug, created_at, updated_at FROM account_teams WHERE slug = ?1',
    )
    .bind(slug)
    .first<AccountTeamRecord>();
}

export async function findTeamMemberRole(
  db: D1Database,
  teamId: string,
  userId: number,
): Promise<TeamRole | null> {
  const row = await db
    .prepare('SELECT role FROM team_members WHERE team_id = ?1 AND user_id = ?2')
    .bind(teamId, userId)
    .first<{ role: TeamRole }>();
  return row?.role ?? null;
}

export async function findTeamMemberWorkspaceRole(
  db: D1Database,
  teamId: string,
  userId: number,
  tenantId: string,
): Promise<TeamRole | null> {
  const row = await db
    .prepare(`
      SELECT tm.role FROM team_members tm
      WHERE tm.team_id = ?1 AND tm.user_id = ?2
        AND (tm.all_workspaces = 1 OR EXISTS (
          SELECT 1 FROM team_member_workspaces tmw
          WHERE tmw.team_member_id = tm.id AND tmw.workspace_id = ?3
        ))
    `)
    .bind(teamId, userId, tenantId)
    .first<{ role: TeamRole }>();
  return row?.role ?? null;
}

export async function findFirstOwnedWorkspaceIdentifier(
  db: D1Database,
  ownerUserId: number,
): Promise<{ id: string; slug: string | null } | null> {
  return db
    .prepare(
      'SELECT id, slug FROM tenants WHERE owner_user_id = ?1 AND active = 1 ORDER BY created_at ASC, id LIMIT 1',
    )
    .bind(ownerUserId)
    .first<{ id: string; slug: string | null }>();
}

export async function findFirstTeamAccessibleWorkspaceIdentifier(
  db: D1Database,
  ownerUserId: number,
  userId: number,
  teamId: string,
): Promise<{ id: string; slug: string | null } | null> {
  return db
    .prepare(`
      SELECT t.id, t.slug FROM tenants t
      WHERE t.owner_user_id = ?1 AND t.active = 1
        AND ${teamMemberHasWorkspaceSql('t', '?2', undefined, '?3')}
      ORDER BY t.created_at ASC, t.id LIMIT 1
    `)
    .bind(ownerUserId, userId, teamId)
    .first<{ id: string; slug: string | null }>();
}

export type JoinedTeam = { name: string; slug: string; workspaces: string[] };

/** Equipes de outras contas de que a pessoa participa, com os negócios liberados para ela. */
export async function listJoinedTeams(db: D1Database, userId: number): Promise<JoinedTeam[]> {
  const { results } = await db
    .prepare(`
      SELECT at.name, at.slug, (
        SELECT json_group_array(name) FROM (
          SELECT t.name FROM tenants t
          WHERE t.owner_user_id = at.owner_user_id AND t.active = 1
            AND ${teamMemberHasWorkspaceSql('t', '?1', undefined, 'at.id')}
          ORDER BY t.name COLLATE NOCASE, t.id
        )
      ) AS workspaces_json
      FROM team_members m
      JOIN account_teams at ON at.id = m.team_id
      JOIN users o ON o.id = at.owner_user_id AND o.active = 1
      WHERE m.user_id = ?1 AND at.owner_user_id <> ?1
      ORDER BY at.name COLLATE NOCASE, at.id
    `)
    .bind(userId)
    .all<{ name: string; slug: string; workspaces_json: string }>();
  return results.map((row) => ({
    name: row.name,
    slug: row.slug,
    workspaces: JSON.parse(row.workspaces_json) as string[],
  }));
}
