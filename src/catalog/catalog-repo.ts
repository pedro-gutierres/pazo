import { refreshAgendaAfterProfessionalChange } from '../agenda/readiness';
import { tenantConfig } from '../account/access';
import type { ProcedureItem, ProfessionalRecord, Tenant } from '../shared/types';

const referencingRules = `SELECT r.name FROM rules r WHERE r.tenant_id=?1 AND (
  EXISTS (SELECT 1 FROM json_each(r.steps_json,'$.service_ids') WHERE value=?2)
  OR json_extract(r.steps_json,'$.service_id')=?2
  OR EXISTS (SELECT 1 FROM json_each(r.steps_json,'$.products') WHERE json_extract(value,'$.id')=?2))`;

/** Nomes das regras que usam o item do catálogo. */
export async function rulesUsingCatalogItem(db: D1Database, tenantId: string, itemId: string) {
  const { results } = await db
    .prepare(referencingRules)
    .bind(tenantId, itemId)
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

/**
 * Grava o catálogo e o escopo dos profissionais num lote só, se nada mudou desde a leitura:
 * a configuração do negócio e o ativo/escopo de cada profissional. Com `rejectReferenced`,
 * também recusa se alguma regra passou a usar o item. Retorna se gravou.
 */
export async function writeCatalog(
  db: D1Database,
  tenant: Tenant,
  itemId: string,
  items: ProcedureItem[],
  professionals: ProfessionalRecord[],
  nextProfessionals: ProfessionalRecord[],
  rejectReferenced: boolean,
) {
  const serialized = JSON.stringify({
    ...tenantConfig(tenant),
    catalog_revision: crypto.randomUUID(),
    procedure_items: items,
  });
  const update = db
    .prepare(`UPDATE tenants SET bot_config=?3 WHERE id=?1 AND bot_config IS ?4
      AND (?5=0 OR NOT EXISTS (${referencingRules}))
      AND (SELECT count(*) FROM professionals WHERE tenant_id=?1)=json_array_length(?6)
      AND NOT EXISTS (SELECT 1 FROM json_each(?6) input WHERE NOT EXISTS
        (SELECT 1 FROM professionals p WHERE p.tenant_id=?1 AND p.id=json_extract(input.value,'$.id')
         AND p.active IS json_extract(input.value,'$.active')
         AND p.catalog_scope_json IS json_extract(input.value,'$.scope')))`)
    .bind(
      tenant.id,
      itemId,
      serialized,
      tenant.bot_config,
      Number(rejectReferenced),
      JSON.stringify(
        professionals.map((p) => ({
          id: p.id,
          active: p.active,
          scope: p.catalog_scope_json ?? null,
        })),
      ),
    );
  const scopeUpdates = nextProfessionals.flatMap((pro, index) =>
    pro === professionals[index]
      ? []
      : [
          db
            .prepare(`UPDATE professionals SET catalog_scope_json=?1
              WHERE tenant_id=?2 AND id=?3 AND EXISTS (SELECT 1 FROM tenants WHERE id=?2 AND bot_config IS ?4)`)
            .bind(pro.catalog_scope_json ?? null, tenant.id, pro.id, serialized),
        ],
  );
  const statements = [update, ...scopeUpdates];
  if (scopeUpdates.length) statements.push(refreshAgendaAfterProfessionalChange(db, tenant.id));
  const [saved] = await db.batch(statements);
  return (saved?.meta.changes ?? 0) > 0;
}
