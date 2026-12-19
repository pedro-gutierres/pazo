import {
  defaultOrdersAttendance,
  type DeliveryZoneInput,
  type OptionGroupInput,
  type OptionPricingRule,
  type OrderDeliveryZone,
  type OrderOption,
  type OrderOptionGroup,
  type OrdersAttendanceConfig,
  type OrdersAttendanceInput,
} from '../../shared/orders-contract';
import type { PixReceipt } from '../../shared/pix-contract';

// Persistência SQL/D1 de configuração, bairros de entrega e grupos de opções de Pedidos (`orders`).

export const ordersSelectionJsonSql = (tenantExpr: string) =>
  `(SELECT json_object(
    'vertical','orders',
    'accepts_delivery',oa.accepts_delivery=1,
    'accepts_pickup',oa.accepts_pickup=1,
    'min_order_cents',oa.min_order_cents,
    'prep_time_minutes',oa.prep_time_minutes,
    'order_hours',coalesce(oa.order_hours,''),
    'accepts_cash_change',oa.accepts_cash_change=1,
    'accepts_pay_on_delivery',oa.accepts_pay_on_delivery=1,
    'pix_key',coalesce(oa.pix_key,''),
    'pix_recipient_name',coalesce(oa.pix_recipient_name,''),
    'max_concurrent_orders',oa.max_concurrent_orders,
    'suggest_upsell',oa.suggest_upsell=1,
    'pre_order_enabled',oa.pre_order_enabled=1,
    'pre_order_min_hours',oa.pre_order_min_hours,
    'pre_order_deposit_percent',oa.pre_order_deposit_percent,
    'allow_catalog_actions',oa.allow_catalog_actions=1,
    'updated_at',oa.updated_at
  ) FROM orders_attendance oa WHERE oa.tenant_id=${tenantExpr})`;

export const ordersConfiguredSql = (tenantExpr: string) =>
  `EXISTS (SELECT 1 FROM orders_attendance oa WHERE oa.tenant_id=${tenantExpr})`;

export const ordersCatalogReferenceSql = `SELECT 'Pedido #' || o.order_number AS name FROM order_items oi
  JOIN orders o ON o.id=oi.order_id AND o.tenant_id=oi.tenant_id
  WHERE oi.tenant_id=?1 AND oi.catalog_item_id=?2 AND o.status IN ('awaiting_payment','new','preparing')`;

interface OrdersAttendanceRow {
  tenant_id: string;
  accepts_delivery: number;
  accepts_pickup: number;
  min_order_cents: number;
  prep_time_minutes: number;
  order_hours: string | null;
  accepts_cash_change: number;
  accepts_pay_on_delivery: number;
  pix_key: string | null;
  pix_recipient_name: string | null;
  max_concurrent_orders: number | null;
  suggest_upsell: number;
  pre_order_enabled: number;
  pre_order_min_hours: number;
  pre_order_deposit_percent: number;
  allow_catalog_actions: number;
  updated_at: string;
}

function mapAttendanceRow(row: OrdersAttendanceRow): OrdersAttendanceConfig {
  return {
    accepts_delivery: row.accepts_delivery === 1,
    accepts_pickup: row.accepts_pickup === 1,
    min_order_cents: row.min_order_cents,
    prep_time_minutes: row.prep_time_minutes,
    order_hours: row.order_hours ?? '',
    accepts_cash_change: row.accepts_cash_change === 1,
    accepts_pay_on_delivery: row.accepts_pay_on_delivery === 1,
    pix_key: row.pix_key ?? '',
    pix_recipient_name: row.pix_recipient_name ?? '',
    max_concurrent_orders: row.max_concurrent_orders,
    suggest_upsell: row.suggest_upsell === 1,
    pre_order_enabled: row.pre_order_enabled === 1,
    pre_order_min_hours: row.pre_order_min_hours,
    pre_order_deposit_percent: row.pre_order_deposit_percent,
    allow_catalog_actions: row.allow_catalog_actions === 1,
    updated_at: row.updated_at,
  };
}

export async function getOrdersAttendance(
  db: D1Database,
  tenantId: string,
  nicheTemplate?: string | null,
): Promise<{ config: OrdersAttendanceConfig; configured: boolean }> {
  const row = await db
    .prepare('SELECT * FROM orders_attendance WHERE tenant_id=?1')
    .bind(tenantId)
    .first<OrdersAttendanceRow>();
  if (!row) {
    return { config: defaultOrdersAttendance(nicheTemplate), configured: false };
  }
  return { config: mapAttendanceRow(row), configured: true };
}

export async function upsertOrdersAttendance(
  db: D1Database,
  tenantId: string,
  input: OrdersAttendanceInput,
): Promise<OrdersAttendanceConfig> {
  await db
    .prepare(
      `INSERT INTO orders_attendance (
         tenant_id,accepts_delivery,accepts_pickup,min_order_cents,prep_time_minutes,
         accepts_cash_change,accepts_pay_on_delivery,
         max_concurrent_orders,suggest_upsell,pre_order_enabled,pre_order_min_hours,
         pre_order_deposit_percent,allow_catalog_actions,updated_at
       ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(tenant_id) DO UPDATE SET
         accepts_delivery=excluded.accepts_delivery,
         accepts_pickup=excluded.accepts_pickup,
         min_order_cents=excluded.min_order_cents,
         prep_time_minutes=excluded.prep_time_minutes,
         accepts_cash_change=excluded.accepts_cash_change,
         accepts_pay_on_delivery=excluded.accepts_pay_on_delivery,
         max_concurrent_orders=excluded.max_concurrent_orders,
         suggest_upsell=excluded.suggest_upsell,
         pre_order_enabled=excluded.pre_order_enabled,
         pre_order_min_hours=excluded.pre_order_min_hours,
         pre_order_deposit_percent=excluded.pre_order_deposit_percent,
         allow_catalog_actions=excluded.allow_catalog_actions,
         updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    )
    .bind(
      tenantId,
      input.accepts_delivery ? 1 : 0,
      input.accepts_pickup ? 1 : 0,
      input.min_order_cents,
      input.prep_time_minutes,
      input.accepts_cash_change ? 1 : 0,
      input.accepts_pay_on_delivery ? 1 : 0,
      input.max_concurrent_orders,
      input.suggest_upsell ? 1 : 0,
      input.pre_order_enabled ? 1 : 0,
      input.pre_order_min_hours,
      input.pre_order_deposit_percent,
      input.allow_catalog_actions ? 1 : 0,
    )
    .run();
  const { config } = await getOrdersAttendance(db, tenantId);
  return config;
}

/** Opções que o dono já contou nas perguntas de criação; o resto vem do vocabulário. */
export interface OrdersAttendanceSeedOverrides {
  accepts_delivery?: boolean;
  accepts_pickup?: boolean;
  pre_order_enabled?: boolean;
}

export function seedOrdersAttendanceStatement(
  db: D1Database,
  tenantId: string,
  nicheTemplate?: string | null,
  overrides: OrdersAttendanceSeedOverrides = {},
): D1PreparedStatement {
  const base = defaultOrdersAttendance(nicheTemplate);
  const defaults = {
    ...base,
    accepts_delivery: overrides.accepts_delivery ?? base.accepts_delivery,
    accepts_pickup: overrides.accepts_pickup ?? base.accepts_pickup,
    pre_order_enabled: overrides.pre_order_enabled ?? base.pre_order_enabled,
  };
  return db
    .prepare(
      `INSERT OR IGNORE INTO orders_attendance (
         tenant_id,accepts_delivery,accepts_pickup,min_order_cents,prep_time_minutes,order_hours,
         accepts_cash_change,accepts_pay_on_delivery,max_concurrent_orders,suggest_upsell,
         pre_order_enabled,pre_order_min_hours,pre_order_deposit_percent,allow_catalog_actions
       ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)`,
    )
    .bind(
      tenantId,
      defaults.accepts_delivery ? 1 : 0,
      defaults.accepts_pickup ? 1 : 0,
      defaults.min_order_cents,
      defaults.prep_time_minutes,
      defaults.order_hours || null,
      defaults.accepts_cash_change ? 1 : 0,
      defaults.accepts_pay_on_delivery ? 1 : 0,
      defaults.max_concurrent_orders,
      defaults.suggest_upsell ? 1 : 0,
      defaults.pre_order_enabled ? 1 : 0,
      defaults.pre_order_min_hours,
      defaults.pre_order_deposit_percent,
      defaults.allow_catalog_actions ? 1 : 0,
    );
}

interface DeliveryZoneRow {
  id: string;
  name: string;
  fee_cents: number;
  estimated_minutes: number;
  active: number;
  position: number;
}

export async function listDeliveryZones(
  db: D1Database,
  tenantId: string,
  onlyActive = false,
): Promise<OrderDeliveryZone[]> {
  const sql = onlyActive
    ? 'SELECT id,name,fee_cents,estimated_minutes,active,position FROM order_delivery_zones WHERE tenant_id=?1 AND active=1 ORDER BY position,name'
    : 'SELECT id,name,fee_cents,estimated_minutes,active,position FROM order_delivery_zones WHERE tenant_id=?1 ORDER BY position,name';
  const { results } = await db.prepare(sql).bind(tenantId).all<DeliveryZoneRow>();
  return results.map((row) => ({
    id: row.id,
    name: row.name,
    fee_cents: row.fee_cents,
    estimated_minutes: row.estimated_minutes,
    active: row.active === 1,
    position: row.position,
  }));
}

export async function createDeliveryZone(
  db: D1Database,
  tenantId: string,
  input: DeliveryZoneInput,
): Promise<OrderDeliveryZone> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO order_delivery_zones (id,tenant_id,name,fee_cents,estimated_minutes,active,position)
       VALUES (?1,?2,?3,?4,?5,?6,COALESCE((SELECT max(position)+1 FROM order_delivery_zones WHERE tenant_id=?2),0))`,
    )
    .bind(id, tenantId, input.name, input.fee_cents, input.estimated_minutes, input.active ? 1 : 0)
    .run();
  const row = await db
    .prepare(
      'SELECT id,name,fee_cents,estimated_minutes,active,position FROM order_delivery_zones WHERE tenant_id=?1 AND id=?2',
    )
    .bind(tenantId, id)
    .first<DeliveryZoneRow>();
  return {
    id,
    name: row?.name ?? input.name,
    fee_cents: row?.fee_cents ?? input.fee_cents,
    estimated_minutes: row?.estimated_minutes ?? input.estimated_minutes,
    active: (row?.active ?? 1) === 1,
    position: row?.position ?? 0,
  };
}

export async function updateDeliveryZone(
  db: D1Database,
  tenantId: string,
  zoneId: string,
  input: DeliveryZoneInput,
): Promise<OrderDeliveryZone | null> {
  const result = await db
    .prepare(
      `UPDATE order_delivery_zones
       SET name=?3,fee_cents=?4,estimated_minutes=?5,active=?6,updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2`,
    )
    .bind(
      tenantId,
      zoneId,
      input.name,
      input.fee_cents,
      input.estimated_minutes,
      input.active ? 1 : 0,
    )
    .run();
  if (!result.meta.changes) return null;
  const row = await db
    .prepare(
      'SELECT id,name,fee_cents,estimated_minutes,active,position FROM order_delivery_zones WHERE tenant_id=?1 AND id=?2',
    )
    .bind(tenantId, zoneId)
    .first<DeliveryZoneRow>();
  return row
    ? {
        id: row.id,
        name: row.name,
        fee_cents: row.fee_cents,
        estimated_minutes: row.estimated_minutes,
        active: row.active === 1,
        position: row.position,
      }
    : null;
}

export async function deleteDeliveryZone(
  db: D1Database,
  tenantId: string,
  zoneId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM order_delivery_zones WHERE tenant_id=?1 AND id=?2')
    .bind(tenantId, zoneId)
    .run();
  return Boolean(result.meta.changes);
}

interface OptionGroupRow {
  id: string;
  catalog_item_id: string;
  name: string;
  min_select: number;
  max_select: number;
  allow_half_and_half: number;
  pricing_rule: OptionPricingRule;
  position: number;
}

interface OptionRow {
  id: string;
  group_id: string;
  name: string;
  price_cents: number;
  available: number;
  position: number;
}

export async function listOptionGroups(
  db: D1Database,
  tenantId: string,
  catalogItemId?: string,
): Promise<OrderOptionGroup[]> {
  const groupSql = catalogItemId
    ? 'SELECT id,catalog_item_id,name,min_select,max_select,allow_half_and_half,pricing_rule,position FROM order_option_groups WHERE tenant_id=?1 AND catalog_item_id=?2 ORDER BY position,name'
    : 'SELECT id,catalog_item_id,name,min_select,max_select,allow_half_and_half,pricing_rule,position FROM order_option_groups WHERE tenant_id=?1 ORDER BY catalog_item_id,position,name';
  const groupStmt = catalogItemId
    ? db.prepare(groupSql).bind(tenantId, catalogItemId)
    : db.prepare(groupSql).bind(tenantId);
  const optSql = catalogItemId
    ? `SELECT o.id,o.group_id,o.name,o.price_cents,o.available,o.position
       FROM order_options o
       JOIN order_option_groups g ON g.id=o.group_id AND g.tenant_id=o.tenant_id
       WHERE o.tenant_id=?1 AND g.catalog_item_id=?2
       ORDER BY o.position,o.name`
    : 'SELECT id,group_id,name,price_cents,available,position FROM order_options WHERE tenant_id=?1 ORDER BY group_id,position,name';
  const optStmt = catalogItemId
    ? db.prepare(optSql).bind(tenantId, catalogItemId)
    : db.prepare(optSql).bind(tenantId);

  const [groupsRes, optsRes] = await Promise.all([
    groupStmt.all<OptionGroupRow>(),
    optStmt.all<OptionRow>(),
  ]);

  const byGroup = new Map<string, OrderOption[]>();
  for (const row of optsRes.results) {
    const list = byGroup.get(row.group_id) ?? [];
    list.push({
      id: row.id,
      group_id: row.group_id,
      name: row.name,
      price_cents: row.price_cents,
      available: row.available === 1,
      position: row.position,
    });
    byGroup.set(row.group_id, list);
  }
  return groupsRes.results.map((row) => ({
    id: row.id,
    catalog_item_id: row.catalog_item_id,
    name: row.name,
    min_select: row.min_select,
    max_select: row.max_select,
    allow_half_and_half: row.allow_half_and_half === 1,
    pricing_rule: row.pricing_rule,
    position: row.position,
    options: byGroup.get(row.id) ?? [],
  }));
}

export async function saveOptionGroup(
  db: D1Database,
  tenantId: string,
  input: OptionGroupInput,
  groupId?: string,
): Promise<OrderOptionGroup> {
  const id = groupId ?? crypto.randomUUID();
  const statements: D1PreparedStatement[] = [];
  if (groupId) {
    statements.push(
      db
        .prepare(
          `UPDATE order_option_groups
           SET name=?3,min_select=?4,max_select=?5,allow_half_and_half=?6,pricing_rule=?7,updated_at=datetime('now')
           WHERE tenant_id=?1 AND id=?2 AND catalog_item_id=?8`,
        )
        .bind(
          tenantId,
          id,
          input.name,
          input.min_select,
          input.max_select,
          input.allow_half_and_half ? 1 : 0,
          input.pricing_rule,
          input.catalog_item_id,
        ),
      db.prepare('DELETE FROM order_options WHERE tenant_id=?1 AND group_id=?2').bind(tenantId, id),
    );
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO order_option_groups
             (id,tenant_id,catalog_item_id,name,min_select,max_select,allow_half_and_half,pricing_rule,position)
           VALUES (?1,?2,?3,?4,?5,?6,?7,?8,
             COALESCE((SELECT max(position)+1 FROM order_option_groups WHERE tenant_id=?2 AND catalog_item_id=?3),0))`,
        )
        .bind(
          id,
          tenantId,
          input.catalog_item_id,
          input.name,
          input.min_select,
          input.max_select,
          input.allow_half_and_half ? 1 : 0,
          input.pricing_rule,
        ),
    );
  }

  for (let i = 0; i < input.options.length; i++) {
    const opt = input.options[i]!;
    statements.push(
      db
        .prepare(
          `INSERT INTO order_options (id,tenant_id,group_id,name,price_cents,available,position)
           VALUES (?1,?2,?3,?4,?5,?6,?7)`,
        )
        .bind(
          opt.id || crypto.randomUUID(),
          tenantId,
          id,
          opt.name,
          opt.price_cents,
          opt.available ? 1 : 0,
          i,
        ),
    );
  }
  await db.batch(statements);
  const groups = await listOptionGroups(db, tenantId, input.catalog_item_id);
  const saved = groups.find((g) => g.id === id);
  if (!saved) throw new Error('Grupo de opções não encontrado após salvar.');
  return saved;
}

export async function deleteOptionGroup(
  db: D1Database,
  tenantId: string,
  groupId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM order_option_groups WHERE tenant_id=?1 AND id=?2')
    .bind(tenantId, groupId)
    .run();
  return Boolean(result.meta.changes);
}

/** Grava só o horário de pedidos, que acompanha o horário do negócio. */
export async function saveOrdersHours(
  db: D1Database,
  tenantId: string,
  nicheTemplate: string | null | undefined,
  hours: string,
): Promise<void> {
  await db.batch([
    seedOrdersAttendanceStatement(db, tenantId, nicheTemplate),
    db
      .prepare(`UPDATE orders_attendance SET order_hours=?2,
        updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE tenant_id=?1`)
      .bind(tenantId, hours.trim() || null),
  ]);
}

/** Grava só o Pix; os outros ajustes de Pedidos ficam como estão. */
export async function saveOrdersPix(
  db: D1Database,
  tenantId: string,
  nicheTemplate: string | null | undefined,
  pix: PixReceipt,
): Promise<OrdersAttendanceConfig> {
  await db.batch([
    seedOrdersAttendanceStatement(db, tenantId, nicheTemplate),
    db
      .prepare(`UPDATE orders_attendance SET pix_key=?2,pix_recipient_name=?3,
        updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE tenant_id=?1`)
      .bind(tenantId, pix.pix_key || null, pix.pix_recipient_name || null),
  ]);
  return (await getOrdersAttendance(db, tenantId)).config;
}
