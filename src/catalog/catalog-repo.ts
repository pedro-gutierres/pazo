import {
  refreshAgendaAfterProfessionalChange,
  updateScheduleScopeAfterCatalogDeleteStatement,
  updateScheduleScopeForCatalogItemStatement,
} from '../agenda';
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
  deposit_percent: number | null;
  payment_methods_json: string | null;
  service_payment_instructions: string | null;
  return_after_days: number | null;
  checkout_url: string | null;
  no_checkout_url: number | null;
  product_payment_instructions: string | null;
  fulfillment: string | null;
  questions_json: string | null;
  suggestion_key?: string | null;
  revision?: string;
}

/** Coluna JSON com o catálogo completo do negócio (comum + detalhes), para leitura e travas otimistas. */
export function catalogItemsJsonSql(tenantExpr: string) {
  return `(SELECT json_group_array(json_object(
    'id',c.id,'vertical',c.vertical,'kind',c.kind,'name',c.name,
    'category',c.category,'note',c.note,'photo_media_id',c.photo_media_id,
    'available',c.available,'price_cents',c.price_cents,'currency',c.currency,'price_type',c.price_type,
    'duration',asd.duration,'modality',asd.modality,'deposit_percent',asd.deposit_percent,
    'payment_methods_json',asd.payment_methods_json,'service_payment_instructions',asd.payment_instructions,
    'return_after_days',asd.return_after_days,
    'checkout_url',spd.checkout_url,'no_checkout_url',spd.no_checkout_url,
    'product_payment_instructions',spd.payment_instructions,'fulfillment',spd.fulfillment,
    'questions_json',qsd.questions_json,
    'suggestion_key',c.suggestion_key,
    'revision',c.revision
  ) ORDER BY c.position, c.id)
  FROM catalog_items c
  LEFT JOIN agenda_service_details asd ON asd.tenant_id=c.tenant_id AND asd.item_id=c.id
  LEFT JOIN store_product_details spd ON spd.tenant_id=c.tenant_id AND spd.item_id=c.id
  LEFT JOIN quote_service_details qsd ON qsd.tenant_id=c.tenant_id AND qsd.item_id=c.id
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
      ...(row.deposit_percent ? { deposit_percent: row.deposit_percent } : {}),
      ...(methods ? { payment_methods: methods } : {}),
      ...(paymentInstructions != null ? { payment_instructions: paymentInstructions } : {}),
      ...(row.return_after_days != null ? { return_after_days: row.return_after_days } : {}),
      ...(row.fulfillment != null ? { fulfillment: row.fulfillment } : {}),
      ...(row.questions_json != null
        ? { questions: JSON.parse(row.questions_json) as string[] }
        : {}),
      ...(row.suggestion_key != null ? { suggestion_key: row.suggestion_key } : {}),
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

const professionalsGuard = (tenantParam: string, snapshotParam: string) =>
  `(SELECT count(*) FROM business_people bp JOIN agenda_schedules s ON s.person_id=bp.id AND s.tenant_id=bp.tenant_id WHERE bp.tenant_id=${tenantParam})=json_array_length(${snapshotParam})
    AND NOT EXISTS (SELECT 1 FROM json_each(${snapshotParam}) input WHERE NOT EXISTS
      (SELECT 1 FROM business_people bp JOIN agenda_schedules s ON s.person_id=bp.id AND s.tenant_id=bp.tenant_id
       WHERE bp.tenant_id=${tenantParam} AND bp.id=json_extract(input.value,'$.id')
       AND bp.active IS json_extract(input.value,'$.active')
       AND s.catalog_scope_json IS json_extract(input.value,'$.scope')))`;

/** Nomes das regras/ofertas das verticais que usam o item do catálogo. */
export async function rulesUsingCatalogItem(
  db: D1Database,
  tenantId: string,
  itemId: string,
  referencingSql: string,
) {
  if (!referencingSql.trim()) return [];
  const { results } = await db
    .prepare(referencingSql)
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
    item.suggestion_key ?? null,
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
  referencingSql = '',
  review?: { guard: D1PreparedStatement; pause?: D1PreparedStatement },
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
  const referenceGuard = referencingSql.trim()
    ? `(?4=0 OR NOT EXISTS (${referencingSql}))`
    : '(?4=0 OR 1=1)';
  const guard = `${catalogItemsJsonSql('?1')} IS ?3
    AND ${referenceGuard}
    AND ${professionalsGuard('?1', '?5')}`;

  const primary =
    action.kind === 'create'
      ? db
          .prepare(`INSERT INTO catalog_items(
              id,tenant_id,vertical,kind,name,category,note,photo_media_id,available,
              price_cents,currency,price_type,suggestion_key,position,revision,updated_at
            )
            SELECT ?2,?1,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,
              COALESCE((SELECT max(position)+1 FROM catalog_items WHERE tenant_id=?1),0),
              ?17,strftime('%Y-%m-%dT%H:%M:%fZ','now')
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
                available=?12,price_cents=?13,currency=?14,price_type=?15,suggestion_key=?16,
                revision=?17,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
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
        updateScheduleScopeAfterCatalogDeleteStatement(
          db,
          tenant.id,
          pro.id,
          pro.catalog_scope_json ?? null,
          previous?.catalog_scope_json ?? null,
          itemId,
        ),
      ];
    }
    return [
      updateScheduleScopeForCatalogItemStatement(
        db,
        tenant.id,
        pro.id,
        pro.catalog_scope_json ?? null,
        itemId,
        revision,
      ),
    ];
  });

  const statements = [
    primary,
    ...(review?.pause ? [review.pause] : []),
    ...detailStatements,
    ...scopeUpdates,
  ];
  if (scopeUpdates.length) statements.push(refreshAgendaAfterProfessionalChange(db, tenant.id));
  if (review) statements.unshift(review.guard);
  try {
    const result = await db.batch(statements);
    return (result[review ? 1 : 0]?.meta.changes ?? 0) > 0;
  } catch (error) {
    if (String(error).includes('ATTENDANCE_EDIT_CONFLICT')) return false;
    throw error;
  }
}

export interface SeedCatalogItem {
  id: string;
  vertical: VerticalId;
  name: string;
  category: string;
  priceType: CatalogPriceType;
  position: number;
}

/**
 * Peça de gravação do dono (`catalog`): cria uma oferta sugerida num negócio que acaba de nascer.
 * Sem preço, só "sob avaliação" já entra no atendimento; as outras esperam o dono pôr o preço.
 * Só grava se o negócio chegou a nascer (o limite do plano pode ter barrado a criação).
 */
export function seedCatalogItemStatement(
  db: D1Database,
  tenantId: string,
  item: SeedCatalogItem,
  revision: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO catalog_items(
         id,tenant_id,vertical,kind,name,category,available,price_cents,currency,price_type,
         position,revision,updated_at
       )
       SELECT ?2,?1,?3,'service',?4,?5,?6,NULL,'BRL',?7,?8,?9,strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE EXISTS (SELECT 1 FROM tenants WHERE id=?1)`,
    )
    .bind(
      tenantId,
      item.id,
      item.vertical,
      item.name,
      item.category,
      item.priceType === 'quote' ? 1 : 0,
      item.priceType,
      item.position,
      revision,
    );
}
