import { refreshAgendaAfterProfessionalChange } from '../agenda';
import type {
  CatalogCurrency,
  OfferKind,
  ProfessionalRecord,
  ServiceModality,
  StoredCatalogItem,
  Tenant,
} from '../shared/types';

// Catálogo do negócio em `catalog_items` (dono: catalog). A ordem dos itens segue `position, id`
// e `revision` muda a cada escrita para a trava otimista de `professionals.catalog_scope_json`.

interface CatalogItemRow {
  id: string;
  kind: OfferKind;
  name: string;
  checked: number;
  duration: string | null;
  price: string | null;
  currency: CatalogCurrency | null;
  note: string | null;
  category: string | null;
  pricing: 'paid' | 'free' | null;
  modality: ServiceModality | null;
  checkout_url: string | null;
  no_checkout_url: number;
  advance_payment: number;
  payment_methods_json: string | null;
  payment_instructions: string | null;
  fulfillment: string | null;
  revision?: string;
}

/** Coluna JSON com o catálogo do negócio, para ler junto com o negócio e comparar em travas otimistas. */
export function catalogItemsJsonSql(tenantExpr: string) {
  return `(SELECT json_group_array(json_object(
    'id',c.id,'kind',c.kind,'name',c.name,'checked',c.checked,
    'duration',c.duration,'price',c.price,'currency',c.currency,
    'note',c.note,'category',c.category,'pricing',c.pricing,
    'modality',c.modality,'checkout_url',c.checkout_url,
    'no_checkout_url',c.no_checkout_url,'advance_payment',c.advance_payment,
    'payment_methods_json',c.payment_methods_json,
    'payment_instructions',c.payment_instructions,'fulfillment',c.fulfillment,
    'revision',c.revision
  ) ORDER BY c.position, c.id) FROM catalog_items c WHERE c.tenant_id=${tenantExpr})`;
}

export function parseCatalogItems(json: unknown): StoredCatalogItem[] {
  if (typeof json !== 'string' || !json) return [];
  const rows = JSON.parse(json) as CatalogItemRow[];
  if (!Array.isArray(rows)) return [];
  return rows.map((row): StoredCatalogItem => {
    const methods = row.payment_methods_json
      ? (JSON.parse(row.payment_methods_json) as string[])
      : undefined;
    return {
      id: row.id,
      kind: row.kind ?? 'service',
      name: row.name,
      checked: row.checked !== 0,
      ...(row.duration != null ? { duration: row.duration } : {}),
      ...(row.price != null ? { price: row.price } : {}),
      ...(row.currency != null ? { currency: row.currency } : {}),
      ...(row.note != null ? { note: row.note } : {}),
      ...(row.category != null ? { category: row.category } : {}),
      ...(row.pricing != null ? { pricing: row.pricing } : {}),
      ...(row.modality != null ? { modality: row.modality } : {}),
      ...(row.checkout_url != null ? { checkout_url: row.checkout_url } : {}),
      ...(row.no_checkout_url === 1 ? { no_checkout_url: true } : {}),
      ...(row.advance_payment === 1 ? { advance_payment: true } : {}),
      ...(methods ? { payment_methods: methods } : {}),
      ...(row.payment_instructions != null
        ? { payment_instructions: row.payment_instructions }
        : {}),
      ...(row.fulfillment != null ? { fulfillment: row.fulfillment } : {}),
    };
  });
}

export async function listCatalogItems(
  db: D1Database,
  tenantId: string,
): Promise<StoredCatalogItem[]> {
  const json = await db
    .prepare(`SELECT ${catalogItemsJsonSql('?1')} AS catalog_json`)
    .bind(tenantId)
    .first<string>('catalog_json');
  return parseCatalogItems(json);
}

const referencingRules = `SELECT r.name FROM rules r WHERE r.tenant_id=?1 AND (
  EXISTS (SELECT 1 FROM json_each(r.steps_json,'$.service_ids') WHERE value=?2)
  OR json_extract(r.steps_json,'$.service_id')=?2
  OR EXISTS (SELECT 1 FROM json_each(r.steps_json,'$.products') WHERE json_extract(value,'$.id')=?2))`;

const professionalsGuard = (tenantParam: string, snapshotParam: string) =>
  `(SELECT count(*) FROM business_people bp JOIN agenda_schedules s ON s.person_id=bp.id AND s.tenant_id=bp.tenant_id WHERE bp.tenant_id=${tenantParam})=json_array_length(${snapshotParam})
    AND NOT EXISTS (SELECT 1 FROM json_each(${snapshotParam}) input WHERE NOT EXISTS
      (SELECT 1 FROM business_people bp JOIN agenda_schedules s ON s.person_id=bp.id AND s.tenant_id=bp.tenant_id
       WHERE bp.tenant_id=${tenantParam} AND bp.id=json_extract(input.value,'$.id')
       AND bp.active IS json_extract(input.value,'$.active')
       AND s.catalog_scope_json IS json_extract(input.value,'$.scope')))`;

/** Nomes das regras que usam o item do catálogo. */
export async function rulesUsingCatalogItem(db: D1Database, tenantId: string, itemId: string) {
  const { results } = await db
    .prepare(referencingRules)
    .bind(tenantId, itemId)
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

export type CatalogWriteAction =
  | { kind: 'create'; item: StoredCatalogItem }
  | { kind: 'update'; item: StoredCatalogItem }
  | { kind: 'delete'; itemId: string };

function itemColumnValues(item: StoredCatalogItem) {
  return [
    item.kind ?? 'service',
    item.name,
    item.checked === false ? 0 : 1,
    item.duration ?? null,
    item.price ?? null,
    item.currency ?? null,
    item.note ?? null,
    item.category ?? null,
    item.pricing ?? null,
    item.modality ?? null,
    item.checkout_url ?? null,
    item.no_checkout_url === true ? 1 : 0,
    item.advance_payment === true ? 1 : 0,
    item.payment_methods ? JSON.stringify(item.payment_methods) : null,
    item.payment_instructions ?? null,
    item.fulfillment ?? null,
  ];
}

/**
 * Grava o item em `catalog_items` e o escopo dos profissionais num lote só, se nada mudou desde
 * a leitura: o catálogo e o ativo/escopo de cada profissional. Com `rejectReferenced`, também
 * recusa se alguma regra passou a usar o item. Retorna se gravou.
 */
export async function writeCatalog(
  db: D1Database,
  tenant: Tenant,
  action: CatalogWriteAction,
  professionals: ProfessionalRecord[],
  nextProfessionals: ProfessionalRecord[],
  rejectReferenced: boolean,
) {
  const itemId = action.kind === 'delete' ? action.itemId : action.item.id;
  const revision = crypto.randomUUID();
  const proSnapshot = JSON.stringify(
    professionals.map((p) => ({
      id: p.id,
      active: p.active,
      scope: p.catalog_scope_json ?? null,
    })),
  );
  const guard = `${catalogItemsJsonSql('?1')} IS ?3
    AND (?4=0 OR NOT EXISTS (${referencingRules}))
    AND ${professionalsGuard('?1', '?5')}`;

  const primary =
    action.kind === 'create'
      ? db
          .prepare(`INSERT INTO catalog_items(
              id,tenant_id,kind,name,checked,duration,price,currency,note,category,pricing,modality,
              checkout_url,no_checkout_url,advance_payment,payment_methods_json,payment_instructions,
              fulfillment,position,revision,updated_at
            )
            SELECT ?2,?1,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,
              COALESCE((SELECT max(position)+1 FROM catalog_items WHERE tenant_id=?1),0),
              ?22,strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE ${guard}`)
          .bind(
            tenant.id,
            itemId,
            tenant.catalog_snapshot,
            Number(rejectReferenced),
            proSnapshot,
            ...itemColumnValues(action.item),
            revision,
          )
      : action.kind === 'update'
        ? db
            .prepare(`UPDATE catalog_items SET
                kind=?6,name=?7,checked=?8,duration=?9,price=?10,currency=?11,note=?12,category=?13,
                pricing=?14,modality=?15,checkout_url=?16,no_checkout_url=?17,advance_payment=?18,
                payment_methods_json=?19,payment_instructions=?20,fulfillment=?21,
                revision=?22,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
              WHERE tenant_id=?1 AND id=?2 AND ${guard}`)
            .bind(
              tenant.id,
              itemId,
              tenant.catalog_snapshot,
              Number(rejectReferenced),
              proSnapshot,
              ...itemColumnValues(action.item),
              revision,
            )
        : db
            .prepare(`DELETE FROM catalog_items WHERE tenant_id=?1 AND id=?2 AND ${guard}`)
            .bind(
              tenant.id,
              itemId,
              tenant.catalog_snapshot,
              Number(rejectReferenced),
              proSnapshot,
            );

  const scopeUpdates = nextProfessionals.flatMap((pro, index) => {
    const previous = professionals[index];
    if (pro === previous) return [];
    if (action.kind === 'delete') {
      return [
        db
          .prepare(`UPDATE agenda_schedules SET catalog_scope_json=?1
            WHERE tenant_id=?2 AND person_id=?3 AND catalog_scope_json IS ?4
              AND NOT EXISTS (SELECT 1 FROM catalog_items WHERE tenant_id=?2 AND id=?5)`)
          .bind(
            pro.catalog_scope_json ?? null,
            tenant.id,
            pro.id,
            previous?.catalog_scope_json ?? null,
            itemId,
          ),
      ];
    }
    return [
      db
        .prepare(`UPDATE agenda_schedules SET catalog_scope_json=?1
          WHERE tenant_id=?2 AND person_id=?3
            AND EXISTS (SELECT 1 FROM catalog_items WHERE tenant_id=?2 AND id=?4 AND revision=?5)`)
        .bind(pro.catalog_scope_json ?? null, tenant.id, pro.id, itemId, revision),
    ];
  });

  const statements = [primary, ...scopeUpdates];
  if (scopeUpdates.length) statements.push(refreshAgendaAfterProfessionalChange(db, tenant.id));
  const [saved] = await db.batch(statements);
  return (saved?.meta.changes ?? 0) > 0;
}
