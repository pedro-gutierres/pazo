import { effectiveAccountOfferId } from '../billing';
import type { Tenant, WorkspaceRole } from '../shared/types';
import type { PresetId } from '../shared/business-presets';
import type { GrowthAddonId, VerticalId } from '../shared/vertical-contract';
import type { ArchivedWorkspace } from './workspace-contract';
import { teamMemberHasWorkspaceSql } from './team-access-repo';
import { activePeopleCountSql } from './people-repo';
import { businessAddonsJsonSql } from './workspace-modules';

export type WorkspaceRow = {
  id: string;
  slug: string | null;
  name: string;
  public_name?: string | null;
  preset_id: PresetId;
  vertical: VerticalId;
  niche_template: string | null;
  addons_json: string | null;
  active_people_count: number;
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

/** Endereço do único negócio ativo do titular; `null` quando ele tem nenhum ou mais de um. */
export async function findSoleOwnedWorkspaceSlug(
  db: D1Database,
  ownerUserId: number,
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT count(*) AS total, min(coalesce(slug, id)) AS slug
       FROM tenants WHERE owner_user_id = ?1 AND active = 1`,
    )
    .bind(ownerUserId)
    .first<{ total: number; slug: string | null }>();
  return row?.total === 1 ? row.slug : null;
}

// Só exibe telefone no cartão quando ele identifica o negócio sem ambiguidade.
const uniqueNumber = `NOT EXISTS (SELECT 1 FROM whatsapp_accounts other WHERE other.tenant_id=t.id AND other.account_id<>w.account_id)`;

export async function listOwnedWorkspaceRows(
  db: D1Database,
  ownerUserId: number,
): Promise<WorkspaceRow[]> {
  const { results } = await db
    .prepare(`
    SELECT
      t.id, t.slug, t.name, json_extract(t.business_profile, '$.business_name') AS public_name,
      t.preset_id, t.vertical, t.niche_template,
      ${businessAddonsJsonSql('t.id')} AS addons_json,
      ${activePeopleCountSql('t.id')} AS active_people_count,
      t.owner_user_id, w.phone_number_id, w.display_phone, t.created_at,
      'owner' AS role,
      u.name AS owner_name, u.email AS owner_email
    FROM tenants t
    LEFT JOIN whatsapp_accounts w ON w.tenant_id=t.id AND ${uniqueNumber}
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
        t.id, t.slug, t.name, json_extract(t.business_profile, '$.business_name') AS public_name,
        t.preset_id, t.vertical, t.niche_template,
        ${businessAddonsJsonSql('t.id')} AS addons_json,
        ${activePeopleCountSql('t.id')} AS active_people_count,
        t.owner_user_id, w.phone_number_id, w.display_phone, t.created_at,
        tm.role AS role,
        u.name AS owner_name, u.email AS owner_email
      FROM tenants t
      JOIN team_members tm ON tm.team_id = ?2 AND tm.user_id = ?1
      LEFT JOIN whatsapp_accounts w ON w.tenant_id=t.id AND ${uniqueNumber}
      LEFT JOIN users u ON u.id = t.owner_user_id
      WHERE t.owner_user_id = ?3 AND t.active = 1
        AND ${teamMemberHasWorkspaceSql('t', '?1', undefined, '?2')}
      ORDER BY t.created_at DESC, t.id
    `)
    .bind(userId, teamId, ownerUserId)
    .all<WorkspaceRow>();
  return results;
}

export interface ExistingCreationRequestRow {
  id: string;
  slug: string | null;
  name: string;
  preset_id: PresetId;
  niche_template: string | null;
  addons_json: string | null;
  created_at: string;
  active: number;
  creation_request_hash: string | null;
}

export async function findWorkspaceByCreationRequest(
  db: D1Database,
  ownerUserId: number,
  requestId: string,
): Promise<ExistingCreationRequestRow | null> {
  return db
    .prepare(
      `SELECT t.id, t.slug, t.name, t.preset_id, t.niche_template,
              ${businessAddonsJsonSql('t.id')} AS addons_json,
              t.created_at, t.active, t.creation_request_hash
       FROM tenants t
       WHERE t.owner_user_id = ?1 AND t.creation_request_id = ?2
       LIMIT 1`,
    )
    .bind(ownerUserId, requestId)
    .first<ExistingCreationRequestRow>();
}

export async function insertWorkspaceWithinPlanLimit(
  db: D1Database,
  params: {
    id: string;
    slug: string;
    name: string;
    botConfigJson: string;
    presetId: PresetId;
    nicheTemplate: string | null;
    addons: readonly GrowthAddonId[];
    createdAt: string;
    ownerUserId: number;
    creationRequestId?: string;
    creationRequestHash?: string;
    seedOwnerPerson?: boolean;
    extraStatements?: readonly D1PreparedStatement[];
  },
): Promise<'created' | 'limit' | 'duplicate_request'> {
  const insertTenant = db
    .prepare(`
    INSERT INTO tenants (id,slug,name,contact_email,business_profile,preset_id,niche_template,
      owner_user_id,created_at,creation_request_id,creation_request_hash)
    SELECT ?1,?2,?3,u.email,?4,?5,?6,u.id,?7,?9,?10
    FROM users u JOIN plan_offers o ON o.id=${effectiveAccountOfferId}
    WHERE u.id=?8 AND u.active=1 AND (o.workspaces IS NULL OR
      (SELECT COUNT(*) FROM tenants WHERE owner_user_id=u.id AND active=1)<o.workspaces)
  `)
    .bind(
      params.id,
      params.slug,
      params.name,
      params.botConfigJson,
      params.presetId,
      params.nicheTemplate,
      params.createdAt,
      params.ownerUserId,
      params.creationRequestId ?? null,
      params.creationRequestHash ?? null,
    );
  const insertOwnerPerson = db
    .prepare(
      `INSERT INTO business_people (tenant_id, name, user_id, roles_json, position, active)
       SELECT t.id, COALESCE(NULLIF(TRIM(u.name), ''), t.name), u.id, '["resource","handoff"]', 0, 1
       FROM tenants t JOIN users u ON u.id = t.owner_user_id
       WHERE t.id = ?1 AND NOT EXISTS (SELECT 1 FROM business_people WHERE tenant_id = t.id)`,
    )
    .bind(params.id);
  const addonStatements = params.addons.map((addon) =>
    db
      .prepare(`INSERT OR IGNORE INTO business_addons(tenant_id,addon)
        SELECT ?1,?2 WHERE EXISTS (SELECT 1 FROM tenants WHERE id=?1)`)
      .bind(params.id, addon),
  );
  const statements: D1PreparedStatement[] = [
    insertTenant,
    ...(params.seedOwnerPerson === false ? [] : [insertOwnerPerson]),
    ...(params.extraStatements ?? []),
    ...addonStatements,
  ];
  try {
    const [created] = await db.batch(statements);
    return created?.meta.changes ? 'created' : 'limit';
  } catch (error) {
    if (
      params.creationRequestId &&
      String(error).includes('UNIQUE constraint failed') &&
      String(error).includes('creation_request_id')
    ) {
      return 'duplicate_request';
    }
    throw error;
  }
}

/**
 * Atualiza nome, vocabulário e ferramentas de crescimento (`business_addons`) num lote só. O
 * modelo (`preset_id`) é travado na criação e não muda aqui.
 * Remover `followup` ou `tracking` aciona `followup_addon_removed` / `tracking_addon_removed`.
 */
export async function updateWorkspaceMetadataAndAddons(
  db: D1Database,
  params: {
    tenantId: string;
    name: string | null;
    nicheTemplate?: string | null;
    updateNicheTemplate: boolean;
    addonsToEnable: readonly GrowthAddonId[];
    addonsToDisable: readonly GrowthAddonId[];
  },
): Promise<boolean> {
  const updateTenant = db
    .prepare(`
    UPDATE tenants SET
      name=COALESCE(?1,name),
      niche_template=CASE WHEN ?2=1 THEN ?3 ELSE niche_template END
    WHERE id=?4 AND active=1
  `)
    .bind(
      params.name,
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

/**
 * Condição SQL de negócio vazio: sem item na oferta, sem pessoa/escala/agendamento,
 * sem conexão/integração, sem regra de atendimento e sem conversa/pedido/orçamento.
 * Linhas padrão automaticamente semeadas (agenda_config, orders_attendance, quotes_attendance)
 * não contam como trabalho do usuário.
 */
export function emptyWorkspaceSql(tenantColumn: string): string {
  return `NOT EXISTS (SELECT 1 FROM catalog_items WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM channel_accounts WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM conversations WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM business_people WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM agenda_schedules WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM appointments WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM rules WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM orders WHERE tenant_id=${tenantColumn})
  AND NOT EXISTS (SELECT 1 FROM quotes WHERE tenant_id=${tenantColumn})`;
}

const EMPTY_WORKSPACE_SQL = emptyWorkspaceSql('tenants.id');

export async function workspaceIsEmpty(db: D1Database, tenantId: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS empty FROM tenants WHERE id=?1 AND active=1 AND ${EMPTY_WORKSPACE_SQL}`)
    .bind(tenantId)
    .first<{ empty: number }>();
  return row?.empty === 1;
}

/**
 * Troca modelo, vocabulário, perfil e ferramentas de crescimento de um negócio ainda vazio, num
 * lote só. A troca do modelo é conferida pela própria gravação: se o negócio deixou de estar
 * vazio, nada muda e o lote para no primeiro passo.
 */
export async function rebuildWorkspaceRow(
  db: D1Database,
  params: {
    tenantId: string;
    ownerUserId: number;
    name: string;
    botConfigJson: string;
    presetId: PresetId;
    nicheTemplate: string | null;
    addons: readonly GrowthAddonId[];
    extraStatements?: readonly D1PreparedStatement[];
  },
): Promise<boolean> {
  const updateTenant = db
    .prepare(
      `UPDATE tenants SET name=?3, business_profile=?4, preset_id=?5, niche_template=?6
       WHERE id=?1 AND owner_user_id=?2 AND active=1 AND ${EMPTY_WORKSPACE_SQL}`,
    )
    .bind(
      params.tenantId,
      params.ownerUserId,
      params.name,
      params.botConfigJson,
      params.presetId,
      params.nicheTemplate,
    );
  // Os passos seguintes só valem se o negócio já está no modelo novo.
  const rebuilt = `EXISTS (SELECT 1 FROM tenants WHERE id=?1 AND preset_id=?2 AND business_profile=?3)`;
  const clearAddons = db
    .prepare(`DELETE FROM business_addons WHERE tenant_id=?1 AND ${rebuilt}`)
    .bind(params.tenantId, params.presetId, params.botConfigJson);
  const addonStatements = params.addons.map((addon) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO business_addons(tenant_id,addon) SELECT ?1,?4 WHERE ${rebuilt}`,
      )
      .bind(params.tenantId, params.presetId, params.botConfigJson, addon),
  );
  const [updated] = await db.batch([
    updateTenant,
    clearAddons,
    ...addonStatements,
    ...(params.extraStatements ?? []),
  ]);
  return Boolean(updated?.meta.changes);
}

/**
 * Leva o negócio para o modelo em que ele cresceu. Confere o modelo de partida na própria
 * gravação: se ele mudou no meio do caminho, nada muda.
 */
export async function growWorkspaceRow(
  db: D1Database,
  params: { tenantId: string; from: PresetId; to: PresetId; nicheTemplate: string | null },
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE tenants SET preset_id=?3, niche_template=?4 WHERE id=?1 AND preset_id=?2 AND active=1`,
    )
    .bind(params.tenantId, params.from, params.to, params.nicheTemplate)
    .run();
  return result.meta.changes === 1;
}

const CHANNELS_CONNECTED_SQL = `EXISTS (SELECT 1 FROM channel_accounts
  WHERE tenant_id=tenants.id AND status<>'disconnected')`;

/** Último negócio ativo de uma conta cujo plano ainda renova: a cobrança precisa de um negócio. */
const LAST_WITH_RENEWAL_SQL = `(NOT EXISTS (SELECT 1 FROM tenants other
    WHERE other.owner_user_id=tenants.owner_user_id AND other.active=1 AND other.id<>tenants.id)
  AND EXISTS (SELECT 1 FROM users u WHERE u.id=tenants.owner_user_id
    AND u.stripe_subscription_id IS NOT NULL AND u.billing_status IN ('active','past_due')
    AND u.renewal_canceled_at IS NULL))`;

/** O que impede de arquivar o negócio agora; `null` quando ele não está ativo ou não é da pessoa. */
export async function archiveObstacles(db: D1Database, tenantId: string, ownerUserId: number) {
  return db
    .prepare(`SELECT ${CHANNELS_CONNECTED_SQL} AS connected, ${LAST_WITH_RENEWAL_SQL} AS renews
      FROM tenants WHERE id=?1 AND owner_user_id=?2 AND active=1`)
    .bind(tenantId, ownerUserId)
    .first<{ connected: number; renews: number }>();
}

/** Arquiva só se, na hora da gravação, nada impedir. */
export async function archiveWorkspaceRow(db: D1Database, tenantId: string, ownerUserId: number) {
  const write = await db
    .prepare(`UPDATE tenants SET active=0 WHERE id=?1 AND owner_user_id=?2 AND active=1
      AND NOT ${CHANNELS_CONNECTED_SQL} AND NOT ${LAST_WITH_RENEWAL_SQL}`)
    .bind(tenantId, ownerUserId)
    .run();
  return write.meta.changes > 0;
}

/** Traz de volta só se couber no plano na hora da gravação, mesmo com dois pedidos juntos. */
export async function restoreWorkspaceRow(db: D1Database, slug: string, ownerUserId: number) {
  const write = await db
    .prepare(`UPDATE tenants SET active=1 WHERE slug=?1 AND owner_user_id=?2 AND active=0 AND deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM users u JOIN plan_offers o ON o.id=${effectiveAccountOfferId}
        WHERE u.id=?2 AND u.active=1 AND (o.workspaces IS NULL OR
          (SELECT COUNT(*) FROM tenants t WHERE t.owner_user_id=?2 AND t.active=1)<o.workspaces))`)
    .bind(slug, ownerUserId)
    .run();
  return write.meta.changes > 0;
}

export async function listArchivedWorkspaces(
  db: D1Database,
  ownerUserId: number,
): Promise<ArchivedWorkspace[]> {
  const { results } = await db
    .prepare(
      'SELECT slug, name FROM tenants WHERE owner_user_id=?1 AND active=0 AND deleted_at IS NULL AND slug IS NOT NULL ORDER BY name COLLATE NOCASE, id',
    )
    .bind(ownerUserId)
    .all<ArchivedWorkspace>();
  return results;
}
