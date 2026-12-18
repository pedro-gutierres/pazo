/** Negócio arquivado da pessoa, ainda não excluído; `null` quando não há. */
export function findArchivedWorkspace(db: D1Database, slug: string, ownerUserId: number) {
  return db
    .prepare(`SELECT id, name FROM tenants
      WHERE slug=?1 AND owner_user_id=?2 AND active=0 AND deleted_at IS NULL`)
    .bind(slug, ownerUserId)
    .first<{ id: string; name: string }>();
}

/**
 * Marca o negócio arquivado como excluído. Depois disso ele não volta mais, então nada pode trazê-lo
 * de volta enquanto os dados são apagados. Devolve se marcou.
 */
export async function markWorkspaceDeleted(db: D1Database, tenantId: string, ownerUserId: number) {
  const write = await db
    .prepare(`UPDATE tenants SET deleted_at=datetime('now')
      WHERE id=?1 AND owner_user_id=?2 AND active=0 AND deleted_at IS NULL`)
    .bind(tenantId, ownerUserId)
    .run();
  return write.meta.changes > 0;
}

/** Desfaz a marca quando os dados não puderam ser apagados, para a pessoa tentar de novo. */
export async function unmarkWorkspaceDeleted(db: D1Database, tenantId: string) {
  await db.prepare('UPDATE tenants SET deleted_at=NULL WHERE id=?1').bind(tenantId).run();
}

/**
 * Apaga o que a conta guarda do negócio excluído: pessoas, ferramentas ligadas e acessos da equipe.
 * A linha do negócio fica, com o nome, só porque o histórico de cobrança aponta para ela.
 */
export function eraseAccountBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM business_people WHERE tenant_id=?1').bind(tenantId),
    db.prepare('DELETE FROM business_addons WHERE tenant_id=?1').bind(tenantId),
    db.prepare('DELETE FROM team_member_workspaces WHERE workspace_id=?1').bind(tenantId),
    db
      .prepare(`UPDATE team_invites SET workspace_ids_json=(
          SELECT json_group_array(value) FROM json_each(team_invites.workspace_ids_json) WHERE value<>?1)
        WHERE EXISTS (SELECT 1 FROM json_each(team_invites.workspace_ids_json) WHERE value=?1)`)
      .bind(tenantId),
    db
      .prepare(`UPDATE tenants SET business_profile='{}', legal_name=NULL, cnpj=NULL,
          admin_phone=NULL, responsible_name=NULL, contact_email=NULL WHERE id=?1`)
      .bind(tenantId),
  ];
}
