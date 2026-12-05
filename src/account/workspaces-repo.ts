import { validAgendaAvailability } from '../agenda';
import { effectiveAccountOfferId } from '../billing';
import type { Tenant, WorkspaceRole } from '../shared/types';
import { teamMemberHasWorkspaceSql } from './team-access-repo';

export type WorkspaceRow = {
  id: string;
  slug: string | null;
  name: string;
  modules_json: string | null;
  team_structure: string | null;
  owner_user_id: number | null;
  phone_number_id: string;
  wa_display_phone: string | null;
  created_at: string;
  role: WorkspaceRole;
  owner_name: string | null;
  owner_email: string | null;
};

export async function findWorkspaceStatusByIdentifier(
  db: D1Database,
  identifier: string,
): Promise<{ id: string; active: number } | null> {
  return db
    .prepare('SELECT id,active FROM tenants WHERE slug=?1 OR id=?2 ORDER BY slug=?1 DESC LIMIT 1')
    .bind(identifier.toLowerCase(), identifier)
    .first<{ id: string; active: number }>();
}

export async function updateWorkspaceScheduleModeIfAvailable(
  db: D1Database,
  tenantId: string,
  mode: string,
  reviewedAt: string,
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE tenants SET schedule_mode=?2,agenda_reviewed_at=?3,agenda_ready_at=?3
      WHERE id=?1 AND (${validAgendaAvailability})`)
    .bind(tenantId, mode, reviewedAt)
    .run();
  return Boolean(result.meta.changes);
}

export async function listOwnedWorkspaceRows(
  db: D1Database,
  ownerUserId: number,
): Promise<WorkspaceRow[]> {
  const { results } = await db
    .prepare(`
    SELECT
      t.id, t.slug, t.name, t.modules_json,
      CASE WHEN json_valid(t.bot_config) THEN json_extract(t.bot_config, '$.team_structure') ELSE NULL END AS team_structure,
      t.owner_user_id, t.phone_number_id, t.wa_display_phone, t.created_at,
      'owner' AS role,
      u.name AS owner_name, u.email AS owner_email
    FROM tenants t
    LEFT JOIN users u ON u.id = t.owner_user_id
    WHERE t.owner_user_id = ?1 AND t.active = 1
    ORDER BY t.created_at DESC, t.id
  `)
    .bind(ownerUserId)
    .all<WorkspaceRow>();
  return results;
}

export async function listTeamMemberWorkspaceRows(
  db: D1Database,
  userId: number,
  teamId: string,
  ownerUserId: number,
): Promise<WorkspaceRow[]> {
  const { results } = await db
    .prepare(`
      SELECT
        t.id, t.slug, t.name, t.modules_json,
        CASE WHEN json_valid(t.bot_config) THEN json_extract(t.bot_config, '$.team_structure') ELSE NULL END AS team_structure,
        t.owner_user_id, t.phone_number_id, t.wa_display_phone, t.created_at,
        tm.role AS role,
        u.name AS owner_name, u.email AS owner_email
      FROM tenants t
      JOIN team_members tm ON tm.team_id = ?2 AND tm.user_id = ?1
      LEFT JOIN users u ON u.id = t.owner_user_id
      WHERE t.owner_user_id = ?3 AND t.active = 1
        AND ${teamMemberHasWorkspaceSql('t', '?1', undefined, '?2')}
      ORDER BY t.created_at DESC, t.id
    `)
    .bind(userId, teamId, ownerUserId)
    .all<WorkspaceRow>();
  return results;
}

export async function insertWorkspaceWithinPlanLimit(
  db: D1Database,
  params: {
    id: string;
    slug: string;
    name: string;
    phoneNumberId: string;
    botConfigJson: string;
    modulesJson: string;
    createdAt: string;
    ownerUserId: number;
  },
): Promise<boolean> {
  const created = await db
    .prepare(`
    INSERT INTO tenants (id,slug,name,phone_number_id,contact_email,bot_config,modules_json,
      schedule_mode,owner_user_id,created_at)
    SELECT ?1,?2,?3,?4,u.email,?5,?6,'pazo',u.id,?7
    FROM users u JOIN plan_offers o ON o.id=${effectiveAccountOfferId}
    WHERE u.id=?8 AND u.active=1 AND (o.workspaces IS NULL OR
      (SELECT COUNT(*) FROM tenants WHERE owner_user_id=u.id AND active=1)<o.workspaces)
  `)
    .bind(
      params.id,
      params.slug,
      params.name,
      params.phoneNumberId,
      params.botConfigJson,
      params.modulesJson,
      params.createdAt,
      params.ownerUserId,
    )
    .run();
  return Boolean(created.meta.changes);
}

export async function countActiveWorkspaceProfessionals(
  db: D1Database,
  tenantId: string,
): Promise<number> {
  const proRow = await db
    .prepare('SELECT COUNT(*) AS total FROM professionals WHERE tenant_id = ?1 AND active = 1')
    .bind(tenantId)
    .first<{ total: number }>();
  return Number(proRow?.total ?? 0);
}

export async function updateWorkspaceMetadataAndModules(
  db: D1Database,
  tenantId: string,
  name: string | null,
  modulesJson: string | null,
  defaultModulesJson: string,
): Promise<boolean> {
  const result = await db
    .prepare(`
    UPDATE tenants SET name=COALESCE(?1,name),
      modules_json=CASE WHEN ?2 IS NULL THEN modules_json ELSE json_patch(
        json_patch(?3,CASE WHEN json_valid(modules_json) THEN modules_json ELSE '{}' END),?2) END
    WHERE id=?4 AND active=1
  `)
    .bind(name, modulesJson, defaultModulesJson, tenantId)
    .run();
  return Boolean(result.meta.changes);
}

export async function findWorkspaceConfigAndModules(
  db: D1Database,
  tenantId: string,
): Promise<{ bot_config: string; modules_json: string } | null> {
  return db
    .prepare('SELECT bot_config, modules_json FROM tenants WHERE id = ?1')
    .bind(tenantId)
    .first<{ bot_config: string; modules_json: string }>();
}

export function findFirstOwnedWorkspace(db: D1Database, userId: number): Promise<Tenant | null> {
  return db
    .prepare(
      'SELECT t.* FROM tenants t WHERE t.owner_user_id = ?1 AND t.active = 1 ORDER BY t.created_at ASC LIMIT 1',
    )
    .bind(userId)
    .first<Tenant>();
}

/** Define o teto mensal de respostas, só pelo titular de um espaço ativo. Retorna se gravou. */
export async function setMonthlyResponsesLimit(
  db: D1Database,
  tenantId: string,
  ownerUserId: number,
  limit: number | null,
) {
  const write = await db
    .prepare(
      'UPDATE tenants SET monthly_responses_limit=?3 WHERE id=?1 AND owner_user_id=?2 AND active=1',
    )
    .bind(tenantId, ownerUserId, limit)
    .run();
  return write.meta.changes > 0;
}
