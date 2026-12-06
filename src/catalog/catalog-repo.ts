import { refreshAgendaAfterProfessionalChange } from '../agenda';
import type {
  CatalogCurrency,
  OfferKind,
  ProfessionalRecord,
  ServiceModality,
  StoredCatalogItem,
  Tenant,
} from '../shared/types';
import type { CatalogPriceType, VerticalId } from '../shared/vertical-contract';
import { formatCentsAsDecimal, parseCatalogPriceToCents } from './catalog-contract';

// Catálogo comum em `catalog_items` (dono: catalog), com detalhes em tabelas das verticais
// (`agenda_service_details` e `store_product_details`), lidos por JOIN e gravados no mesmo `batch`
// usando as peças de gravação de cada dono.

interface CatalogItemRow {
  id: string;
  vertical: VerticalId;
  kind: OfferKind;
  name: string;
  category: string | null;
  note: string | null;
  photo_media_id: string | null;
  available: number;
  price_cents: number | null;
  currency: CatalogCurrency | null;
  price_type: CatalogPriceType;
  duration: string | null;
  modality: ServiceModality | null;
  advance_payment: number | null;
  payment_methods_json: string | null;
  service_payment_instructions: string | null;
  checkout_url: string | null;
  no_checkout_url: number | null;
  product_payment_instructions: string | null;
  fulfillment: string | null;
  revision?: string;
}

/** Coluna JSON com o catálogo completo do negócio (comum + detalhes), para leitura e travas otimistas. */
export function catalogItemsJsonSql(tenantExpr: string) {
  return `(SELECT json_group_array(json_object(
    'id',c.id,'vertical',c.vertical,'kind',c.kind,'name',c.name,
    'category',c.category,'note',c.note,'photo_media_id',c.photo_media_id,
    'available',c.available,'price_cents',c.price_cents,'currency',c.currency,'price_type',c.price_type,
    'duration',asd.duration,'modality',asd.modality,'advance_payment',asd.advance_payment,
    'payment_methods_json',asd.payment_methods_json,'service_payment_instructions',asd.payment_instructions,
    'checkout_url',spd.checkout_url,'no_checkout_url',spd.no_checkout_url,
    'product_payment_instructions',spd.payment_instructions,'fulfillment',spd.fulfillment,
    'revision',c.revision
  ) ORDER BY c.position, c.id)
  FROM catalog_items c
  LEFT JOIN agenda_service_details asd ON asd.tenant_id=c.tenant_id AND asd.item_id=c.id
  LEFT JOIN store_product_details spd ON spd.tenant_id=c.tenant_id AND spd.item_id=c.id
  WHERE c.tenant_id=${tenantExpr})`;
}

export function parseCatalogItems(json: unknown): StoredCatalogItem[] {
  if (typeof json !== 'string' || !json) return [];
  const rows = JSON.parse(json) as CatalogItemRow[];
  if (!Array.isArray(rows)) return [];
  return rows.map((row): StoredCatalogItem => {
    const methods = row.payment_methods_json
      ? (JSON.parse(row.payment_methods_json) as string[])
      : undefined;
    const isService = !row.kind || row.kind === 'service';
    const paymentInstructions = isService
      ? row.service_payment_instructions
      : row.product_payment_instructions;
    const pricing: 'paid' | 'free' | undefined =
      row.price_cents === 0
        ? 'free'
        : row.price_type === 'quote'
          ? undefined
          : row.price_cents !== null && row.price_cents > 0
            ? 'paid'
            : row.price_type === 'fixed'
              ? 'paid'
              : undefined;
    const price =
      row.price_cents !== null && row.price_cents > 0
        ? formatCentsAsDecimal(row.price_cents)
        : undefined;
    return {
      id: row.id,
      vertical: row.vertical ?? (isService ? 'agenda' : 'store'),
      kind: row.kind ?? 'service',
      name: row.name,
      checked: row.available !== 0,
      ...(row.price_cents !== null ? { price_cents: row.price_cents } : {}),
      ...(row.price_type ? { price_type: row.price_type } : {}),
      ...(price !== undefined ? { price } : {}),
      ...(row.currency != null ? { currency: row.currency } : {}),
      ...(row.photo_media_id != null ? { photo_media_id: row.photo_media_id } : {}),
      ...(row.duration != null ? { duration: row.duration } : {}),
      ...(row.note != null ? { note: row.note } : {}),
      ...(row.category != null ? { category: row.category } : {}),
      ...(pricing != null ? { pricing } : {}),
      ...(row.modality != null ? { modality: row.modality } : {}),
      ...(row.checkout_url != null ? { checkout_url: row.checkout_url } : {}),
      ...(row.no_checkout_url === 1 ? { no_checkout_url: true } : {}),
      ...(row.advance_payment === 1 ? { advance_payment: true } : {}),
      ...(methods ? { payment_methods: methods } : {}),
      ...(paymentInstructions != null ? { payment_instructions: paymentInstructions } : {}),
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
  OR EXISTS (SELECT 1 FROM json_each(r.steps_json,'$.products') WHERE json_extract(value,'$.id')=?2))
  UNION ALL SELECT 'Atendimento da Agenda' FROM agenda_attendance a
    JOIN tenants t ON t.id=a.tenant_id AND t.vertical='agenda'
    WHERE a.tenant_id=?1 AND a.selection_version IS NOT NULL
      AND EXISTS (SELECT 1 FROM json_each(a.service_ids_json) WHERE value=?2)
  UNION ALL SELECT 'Atendimento da Loja' FROM store_attendance s
    JOIN tenants t ON t.id=s.tenant_id AND t.vertical='store'
    WHERE s.tenant_id=?1 AND EXISTS (
      SELECT 1 FROM json_each(s.featured_products_json) WHERE json_extract(value,'$.id')=?2)`;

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

export type CatalogDetailStatementsBuilder = (
  item: StoredCatalogItem,
  revision: string,
) => D1PreparedStatement[];

function commonItemColumnValues(item: StoredCatalogItem) {
  const isService = !item.kind || item.kind === 'service';
  const vertical: VerticalId = item.vertical ?? (isService ? 'agenda' : 'store');
  const priceCents =
    item.pricing === 'free'
      ? 0
      : typeof item.price_cents === 'number'
        ? item.price_cents
        : parseCatalogPriceToCents(item.price);
  const priceType: CatalogPriceType =
    item.price_type ?? (item.pricing === 'free' || item.pricing === 'paid' ? 'fixed' : 'quote');
  return [
    vertical,
    item.kind ?? 'service',
    item.name,
    item.category ?? null,
    item.note ?? null,
    item.photo_media_id ?? null,
    item.checked === false ? 0 : 1,
    priceCents,
    item.currency ?? null,
    priceType,
  ];
}

/**
 * Grava o item comum em `catalog_items`, os detalhes na vertical dona e o escopo em
 * `agenda_schedules` num lote só, se nada mudou desde a leitura. Retorna se gravou.
 */
export async function writeCatalog(
  db: D1Database,
  tenant: Tenant,
  action: CatalogWriteAction,
  professionals: ProfessionalRecord[],
  nextProfessionals: ProfessionalRecord[],
  rejectReferenced: boolean,
  buildDetailStatements?: CatalogDetailStatementsBuilder,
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
              id,tenant_id,vertical,kind,name,category,note,photo_media_id,available,
              price_cents,currency,price_type,position,revision,updated_at
            )
            SELECT ?2,?1,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,
              COALESCE((SELECT max(position)+1 FROM catalog_items WHERE tenant_id=?1),0),
              ?16,strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE ${guard}`)
          .bind(
            tenant.id,
            itemId,
            tenant.catalog_snapshot,
            Number(rejectReferenced),
            proSnapshot,
            ...commonItemColumnValues(action.item),
            revision,
          )
      : action.kind === 'update'
        ? db
            .prepare(`UPDATE catalog_items SET
                vertical=?6,kind=?7,name=?8,category=?9,note=?10,photo_media_id=?11,
                available=?12,price_cents=?13,currency=?14,price_type=?15,
                revision=?16,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
              WHERE tenant_id=?1 AND id=?2 AND ${guard}`)
            .bind(
              tenant.id,
              itemId,
              tenant.catalog_snapshot,
              Number(rejectReferenced),
              proSnapshot,
              ...commonItemColumnValues(action.item),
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

  const detailStatements =
    action.kind !== 'delete' && buildDetailStatements
      ? buildDetailStatements(action.item, revision)
      : [];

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

  const statements = [primary, ...detailStatements, ...scopeUpdates];
  if (scopeUpdates.length) statements.push(refreshAgendaAfterProfessionalChange(db, tenant.id));
  const [saved] = await db.batch(statements);
  return (saved?.meta.changes ?? 0) > 0;
}
