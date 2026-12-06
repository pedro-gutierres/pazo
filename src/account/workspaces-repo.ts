import { initAgendaAttendanceStatement } from '../agenda';
import { effectiveAccountOfferId } from '../billing';
import type { Tenant, WorkspaceRole } from '../shared/types';
import type { AddonId, VerticalId } from '../shared/vertical-contract';
import { teamMemberHasWorkspaceSql } from './team-access-repo';
import { businessAddonsJsonSql } from './workspace-modules';

export type WorkspaceRow = {
  id: string;
  slug: string | null;
  name: string;
  vertical: VerticalId;
  niche_template: string | null;
  addons_json: string | null;
  team_structure: string | null;
  owner_user_id: number | null;
  phone_number_id: string | null;
  display_phone: string | null;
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

export async function listOwnedWorkspaceRows(
  db: D1Database,
  ownerUserId: number,
): Promise<WorkspaceRow[]> {
  const { results } = await db
    .prepare(`
    SELECT
      t.id, t.slug, t.name, t.vertical, t.niche_template,
      ${businessAddonsJsonSql('t.id')} AS addons_json,
      CASE WHEN json_valid(t.business_profile) THEN json_extract(t.business_profile, '$.team_structure') ELSE NULL END AS team_structure,
      t.owner_user_id, w.phone_number_id, w.display_phone, t.created_at,
      'owner' AS role,
      u.name AS owner_name, u.email AS owner_email
    FROM tenants t
    LEFT JOIN whatsapp_accounts w ON w.tenant_id = t.id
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
        t.id, t.slug, t.name, t.vertical, t.niche_template,
        ${businessAddonsJsonSql('t.id')} AS addons_json,
        CASE WHEN json_valid(t.business_profile) THEN json_extract(t.business_profile, '$.team_structure') ELSE NULL END AS team_structure,
        t.owner_user_id, w.phone_number_id, w.display_phone, t.created_at,
        tm.role AS role,
        u.name AS owner_name, u.email AS owner_email
      FROM tenants t
      JOIN team_members tm ON tm.team_id = ?2 AND tm.user_id = ?1
      LEFT JOIN whatsapp_accounts w ON w.tenant_id = t.id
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
    botConfigJson: string;
    vertical: VerticalId;
    nicheTemplate: string | null;
    addons: readonly AddonId[];
    createdAt: string;
    ownerUserId: number;
  },
): Promise<boolean> {
  const insertTenant = db
    .prepare(`
    INSERT INTO tenants (id,slug,name,contact_email,business_profile,vertical,niche_template,
      owner_user_id,created_at)
    SELECT ?1,?2,?3,u.email,?4,?5,?6,u.id,?7
    FROM users u JOIN plan_offers o ON o.id=${effectiveAccountOfferId}
    WHERE u.id=?8 AND u.active=1 AND (o.workspaces IS NULL OR
      (SELECT COUNT(*) FROM tenants WHERE owner_user_id=u.id AND active=1)<o.workspaces)
  `)
    .bind(
      params.id,
      params.slug,
      params.name,
      params.botConfigJson,
      params.vertical,
      params.nicheTemplate,
      params.createdAt,
      params.ownerUserId,
    );
  const addonStatements = params.addons.map((addon) =>
    db
      .prepare(`INSERT OR IGNORE INTO business_addons(tenant_id,addon)
        SELECT ?1,?2 WHERE EXISTS (SELECT 1 FROM tenants WHERE id=?1)`)
      .bind(params.id, addon),
  );
  const [created] = await db.batch([
    insertTenant,
    initAgendaAttendanceStatement(db, params.id, 'pazo'),
    ...addonStatements,
  ]);
  return Boolean(created?.meta.changes);
}

export async function countActiveWorkspaceProfessionals(
  db: D1Database,
  tenantId: string,
): Promise<number> {
  const proRow = await db
    .prepare('SELECT COUNT(*) AS total FROM business_people WHERE tenant_id = ?1 AND active = 1')
    .bind(tenantId)
    .first<{ total: number }>();
  return Number(proRow?.total ?? 0);
}

/**
 * Atualiza nome, vertical, modelo de nicho e ferramentas (`business_addons`) num lote só.
 * Remover `followup` ou `tracking` aciona `followup_addon_removed` / `tracking_addon_removed`.
 */
export async function updateWorkspaceMetadataAndAddons(
  db: D1Database,
  params: {
    tenantId: string;
    name: string | null;
    vertical: VerticalId | null;
    nicheTemplate?: string | null;
    updateNicheTemplate: boolean;
    addonsToEnable: readonly AddonId[];
    addonsToDisable: readonly AddonId[];
  },
): Promise<boolean> {
  const updateTenant = db
    .prepare(`
    UPDATE tenants SET
      name=COALESCE(?1,name),
      vertical=COALESCE(?2,vertical),
      niche_template=CASE WHEN ?3=1 THEN ?4 ELSE niche_template END
    WHERE id=?5 AND active=1
  `)
    .bind(
      params.name,
      params.vertical,
      params.updateNicheTemplate ? 1 : 0,
      params.nicheTemplate ?? null,
      params.tenantId,
    );
  const statements: D1PreparedStatement[] = [updateTenant];
  for (const addon of params.addonsToEnable) {
    statements.push(
      db
        .prepare(`INSERT OR IGNORE INTO business_addons(tenant_id,addon)
          SELECT ?1,?2 WHERE EXISTS (SELECT 1 FROM tenants WHERE id=?1 AND active=1)`)
        .bind(params.tenantId, addon),
    );
  }
  for (const addon of params.addonsToDisable) {
    statements.push(
      db
        .prepare(
          `DELETE FROM business_addons WHERE tenant_id=?1 AND addon=?2
           AND EXISTS (SELECT 1 FROM tenants WHERE id=?1 AND active=1)`,
        )
        .bind(params.tenantId, addon),
    );
  }
  const [result] = await db.batch(statements);
  return Boolean(result?.meta.changes);
}

export async function findWorkspaceConfigAndNiche(
  db: D1Database,
  tenantId: string,
): Promise<{ business_profile: string; niche_template: string | null } | null> {
  return db
    .prepare('SELECT business_profile, niche_template FROM tenants WHERE id = ?1')
    .bind(tenantId)
    .first<{ business_profile: string; niche_template: string | null }>();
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
