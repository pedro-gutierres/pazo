import {
  confirmOrderDeliveryChargeStatement,
  createOrderChargeStatement,
  discardSubjectChargesStatement,
  type ChargeMethod,
} from '../../payments';
import { splitTotal, totalColumn } from '../../shared/list-total';
import type {
  OrderFulfillmentType,
  OrderItemRecord,
  OrderPaymentMethod,
  OrderPaymentStatus,
  OrderProofSummary,
  OrderRecord,
  OrderStatus,
  SelectedOrderItemOption,
} from '../../shared/orders-contract';

// Persistência SQL/D1 de pedidos, itens e rascunhos da conversa (`orders`).

export interface OrderDraftRecord {
  items: Array<{
    catalog_item_id: string | null;
    name: string;
    quantity: number;
    unit_price_cents: number;
    total_cents: number;
    options: SelectedOrderItemOption[];
    notes: string | null;
  }>;
  fulfillment_type: OrderFulfillmentType;
  delivery_zone_id: string | null;
  delivery_address_id: string | null;
  delivery_address_text: string | null;
  scheduled_for: string | null;
  payment_method: OrderPaymentMethod | null;
  change_for_cents: number | null;
  notes: string | null;
}

interface OrderDraftRow {
  items_json: string;
  fulfillment_type: OrderFulfillmentType;
  delivery_zone_id: string | null;
  delivery_address_id: string | null;
  delivery_address_text: string | null;
  scheduled_for: string | null;
  payment_method: OrderPaymentMethod | null;
  change_for_cents: number | null;
  notes: string | null;
}

export async function getOrderDraft(
  db: D1Database,
  tenantId: string,
  conversationId: string,
): Promise<OrderDraftRecord | null> {
  const row = await db
    .prepare('SELECT * FROM order_drafts WHERE tenant_id=?1 AND conversation_id=?2')
    .bind(tenantId, conversationId)
    .first<OrderDraftRow>();
  if (!row) return null;
  return {
    items: JSON.parse(row.items_json) as OrderDraftRecord['items'],
    fulfillment_type: row.fulfillment_type,
    delivery_zone_id: row.delivery_zone_id,
    delivery_address_id: row.delivery_address_id,
    delivery_address_text: row.delivery_address_text,
    scheduled_for: row.scheduled_for,
    payment_method: row.payment_method,
    change_for_cents: row.change_for_cents,
    notes: row.notes,
  };
}

export async function saveOrderDraft(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  draft: OrderDraftRecord,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO order_drafts (
         tenant_id,conversation_id,items_json,fulfillment_type,delivery_zone_id,
         delivery_address_id,delivery_address_text,scheduled_for,payment_method,
         change_for_cents,notes,updated_at
       ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,datetime('now'))
       ON CONFLICT(tenant_id,conversation_id) DO UPDATE SET
         items_json=excluded.items_json,
         fulfillment_type=excluded.fulfillment_type,
         delivery_zone_id=excluded.delivery_zone_id,
         delivery_address_id=excluded.delivery_address_id,
         delivery_address_text=excluded.delivery_address_text,
         scheduled_for=excluded.scheduled_for,
         payment_method=excluded.payment_method,
         change_for_cents=excluded.change_for_cents,
         notes=excluded.notes,
         updated_at=datetime('now')`,
    )
    .bind(
      tenantId,
      conversationId,
      JSON.stringify(draft.items),
      draft.fulfillment_type,
      draft.delivery_zone_id,
      draft.delivery_address_id,
      draft.delivery_address_text,
      draft.scheduled_for,
      draft.payment_method,
      draft.change_for_cents,
      draft.notes,
    )
    .run();
}

interface OrderRow {
  id: string;
  order_number: number;
  contact_id: string | null;
  conversation_id: string | null;
  channel: 'whatsapp' | 'instagram' | 'manual' | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  status: OrderStatus;
  fulfillment_type: OrderFulfillmentType;
  delivery_zone_id: string | null;
  delivery_zone_name: string | null;
  delivery_address_id: string | null;
  delivery_address_text: string | null;
  scheduled_for: string | null;
  subtotal_cents: number;
  delivery_fee_cents: number;
  total_cents: number;
  payment_method: OrderPaymentMethod;
  payment_status: OrderPaymentStatus;
  change_for_cents: number | null;
  deposit_cents: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  prepared_at: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  canceled_at: string | null;
  charge_id: string | null;
  charge_status: 'pending' | 'informed' | 'confirmed' | 'discarded' | 'expired' | null;
  charge_provider: 'mercadopago' | null;
  charge_url: string | null;
  cancel_reason: 'payment_expired' | null;
  charge_amount_cents: number | null;
  charge_proof_reference: string | null;
  charge_proof_data_json: string | null;
}

interface OrderItemRow {
  id: string;
  order_id: string;
  catalog_item_id: string | null;
  name: string;
  quantity: number;
  unit_price_cents: number;
  total_cents: number;
  options_json: string;
  notes: string | null;
  position: number;
}

function parseProofSummary(row: OrderRow): OrderProofSummary | null {
  if (!row.charge_id || !row.charge_status) return null;
  let recipient_name: string | null = null;
  let paid_at: string | null = null;
  let warnings: string[] = [];
  if (row.charge_proof_data_json) {
    try {
      const parsed = JSON.parse(row.charge_proof_data_json) as {
        recipient_name?: string | null;
        paid_at?: string | null;
        warnings?: string[];
      };
      recipient_name = parsed.recipient_name ?? null;
      paid_at = parsed.paid_at ?? null;
      warnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];
    } catch {
      // ignora json malformado
    }
  }
  return {
    charge_id: row.charge_id,
    charge_status: row.charge_status,
    provider: row.charge_provider,
    payment_url: row.charge_status === 'pending' ? row.charge_url : null,
    amount_cents: row.charge_amount_cents,
    proof_reference: row.charge_proof_reference,
    recipient_name,
    paid_at,
    warnings,
  };
}

function hydrateOrders(orderRows: OrderRow[], itemRows: OrderItemRow[]): OrderRecord[] {
  const byOrder = new Map<string, OrderItemRecord[]>();
  for (const row of itemRows) {
    const list = byOrder.get(row.order_id) ?? [];
    list.push({
      id: row.id,
      order_id: row.order_id,
      catalog_item_id: row.catalog_item_id,
      name: row.name,
      quantity: row.quantity,
      unit_price_cents: row.unit_price_cents,
      total_cents: row.total_cents,
      options: JSON.parse(row.options_json) as SelectedOrderItemOption[],
      notes: row.notes,
      position: row.position,
    });
    byOrder.set(row.order_id, list);
  }
  return orderRows.map((row) => ({
    id: row.id,
    order_number: row.order_number,
    contact_id: row.contact_id,
    conversation_id: row.conversation_id,
    channel: row.channel,
    customer_name: row.customer_name,
    customer_phone: row.customer_phone,
    customer_email: row.customer_email ?? null,
    status: row.status,
    fulfillment_type: row.fulfillment_type,
    delivery_zone_id: row.delivery_zone_id,
    delivery_zone_name: row.delivery_zone_name,
    delivery_address_id: row.delivery_address_id,
    delivery_address_text: row.delivery_address_text,
    scheduled_for: row.scheduled_for,
    subtotal_cents: row.subtotal_cents,
    delivery_fee_cents: row.delivery_fee_cents,
    total_cents: row.total_cents,
    payment_method: row.payment_method,
    payment_status: row.payment_status,
    change_for_cents: row.change_for_cents,
    deposit_cents: row.deposit_cents,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
    prepared_at: row.prepared_at,
    dispatched_at: row.dispatched_at,
    completed_at: row.completed_at,
    canceled_at: row.canceled_at,
    cancel_reason: row.cancel_reason,
    items: byOrder.get(row.id) ?? [],
    proof: parseProofSummary(row),
  }));
}

const orderSelectColumns = `o.*,
  ch.id AS charge_id, ch.status AS charge_status, ch.amount_cents AS charge_amount_cents,
  ch.proof_reference AS charge_proof_reference, ch.proof_data_json AS charge_proof_data_json,
  ch.provider AS charge_provider, ch.provider_url AS charge_url,
  (SELECT ct.email FROM contacts ct WHERE ct.id=o.contact_id AND ct.tenant_id=o.tenant_id)
    AS customer_email`;

const orderJoinCharge = `LEFT JOIN charges ch ON ch.id=(
  SELECT c2.id FROM charges c2
  WHERE c2.tenant_id=o.tenant_id AND c2.subject_type='order' AND c2.subject_id=o.id
  ORDER BY (c2.status='informed') DESC, c2.created_at DESC LIMIT 1
)`;

export async function listOrders(
  db: D1Database,
  tenantId: string,
  status?: OrderStatus,
): Promise<{ orders: OrderRecord[]; total: number }> {
  const stmt = status
    ? db
        .prepare(
          `SELECT ${orderSelectColumns},${totalColumn}
           FROM orders o ${orderJoinCharge}
           WHERE o.tenant_id=?1 AND o.status=?2
           ORDER BY o.created_at DESC, o.order_number DESC
           LIMIT 100`,
        )
        .bind(tenantId, status)
    : db
        .prepare(
          `SELECT ${orderSelectColumns},${totalColumn}
           FROM orders o ${orderJoinCharge}
           WHERE o.tenant_id=?1
           ORDER BY o.created_at DESC, o.order_number DESC
           LIMIT 100`,
        )
        .bind(tenantId);
  const { results } = await stmt.all<OrderRow & { total: number }>();
  const { items: orderRows, total } = splitTotal(results);
  if (!orderRows.length) return { orders: [], total: 0 };

  const idsJson = JSON.stringify(orderRows.map((o) => o.id));
  const { results: itemRows } = await db
    .prepare(
      `SELECT * FROM order_items
       WHERE tenant_id=?1 AND order_id IN (SELECT value FROM json_each(?2))
       ORDER BY order_id, position`,
    )
    .bind(tenantId, idsJson)
    .all<OrderItemRow>();

  return { orders: hydrateOrders(orderRows, itemRows), total };
}

export async function getOrderById(
  db: D1Database,
  tenantId: string,
  orderId: string,
): Promise<OrderRecord | null> {
  const row = await db
    .prepare(
      `SELECT ${orderSelectColumns} FROM orders o ${orderJoinCharge} WHERE o.tenant_id=?1 AND o.id=?2`,
    )
    .bind(tenantId, orderId)
    .first<OrderRow>();
  if (!row) return null;
  const { results: itemRows } = await db
    .prepare('SELECT * FROM order_items WHERE tenant_id=?1 AND order_id=?2 ORDER BY position')
    .bind(tenantId, orderId)
    .all<OrderItemRow>();
  return hydrateOrders([row], itemRows)[0] ?? null;
}

export async function getLatestOpenOrderForConversation(
  db: D1Database,
  tenantId: string,
  conversationId: string,
): Promise<OrderRecord | null> {
  const row = await db
    .prepare(
      `SELECT ${orderSelectColumns} FROM orders o ${orderJoinCharge}
       WHERE o.tenant_id=?1 AND o.conversation_id=?2 AND o.status<>'canceled'
       ORDER BY o.created_at DESC, o.order_number DESC LIMIT 1`,
    )
    .bind(tenantId, conversationId)
    .first<OrderRow>();
  if (!row) return null;
  const { results: itemRows } = await db
    .prepare('SELECT * FROM order_items WHERE tenant_id=?1 AND order_id=?2 ORDER BY position')
    .bind(tenantId, row.id)
    .all<OrderItemRow>();
  return hydrateOrders([row], itemRows)[0] ?? null;
}

export async function countActiveOrders(db: D1Database, tenantId: string): Promise<number> {
  const count = await db
    .prepare(
      `SELECT count(*) AS total FROM orders WHERE tenant_id=?1 AND status IN ('new','preparing')`,
    )
    .bind(tenantId)
    .first<number>('total');
  return Number(count ?? 0);
}

export async function insertOrderWithCharge(
  db: D1Database,
  input: {
    tenantId: string;
    contactId: string | null;
    conversationId: string | null;
    channel: 'whatsapp' | 'instagram' | 'manual';
    customerName: string | null;
    customerPhone: string | null;
    fulfillmentType: OrderFulfillmentType;
    deliveryZoneId: string | null;
    deliveryZoneName: string | null;
    deliveryAddressId: string | null;
    deliveryAddressText: string | null;
    scheduledFor: string | null;
    subtotalCents: number;
    deliveryFeeCents: number;
    totalCents: number;
    paymentMethod: OrderPaymentMethod;
    paymentStatus: OrderPaymentStatus;
    /** `awaiting_payment` quando o pagamento é online: só entra em "Novos" depois de pago. */
    status?: 'new' | 'awaiting_payment';
    changeForCents: number | null;
    depositCents: number | null;
    notes: string | null;
    items: Array<{
      catalogItemId: string | null;
      name: string;
      quantity: number;
      unitPriceCents: number;
      totalCents: number;
      options: SelectedOrderItemOption[];
      notes: string | null;
    }>;
  },
): Promise<OrderRecord> {
  const orderId = crypto.randomUUID();
  const nextNumberRow = await db
    .prepare('SELECT COALESCE(MAX(order_number), 0) + 1 AS next_num FROM orders WHERE tenant_id=?1')
    .bind(input.tenantId)
    .first<{ next_num: number }>();
  const orderNumber = Number(nextNumberRow?.next_num ?? 1);

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO orders (
           id,tenant_id,order_number,contact_id,conversation_id,channel,customer_name,customer_phone,
           status,fulfillment_type,delivery_zone_id,delivery_zone_name,delivery_address_id,
           delivery_address_text,scheduled_for,subtotal_cents,delivery_fee_cents,total_cents,
           payment_method,payment_status,change_for_cents,deposit_cents,notes
         ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?23,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22)`,
      )
      .bind(
        orderId,
        input.tenantId,
        orderNumber,
        input.contactId,
        input.conversationId,
        input.channel,
        input.customerName,
        input.customerPhone,
        input.fulfillmentType,
        input.deliveryZoneId,
        input.deliveryZoneName,
        input.deliveryAddressId,
        input.deliveryAddressText,
        input.scheduledFor,
        input.subtotalCents,
        input.deliveryFeeCents,
        input.totalCents,
        input.paymentMethod,
        input.paymentStatus,
        input.changeForCents,
        input.depositCents,
        input.notes,
        input.status ?? 'new',
      ),
  ];

  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i]!;
    statements.push(
      db
        .prepare(
          `INSERT INTO order_items (
             id,tenant_id,order_id,catalog_item_id,name,quantity,unit_price_cents,total_cents,options_json,notes,position
           ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)`,
        )
        .bind(
          crypto.randomUUID(),
          input.tenantId,
          orderId,
          item.catalogItemId,
          item.name,
          item.quantity,
          item.unitPriceCents,
          item.totalCents,
          JSON.stringify(item.options),
          item.notes,
          i,
        ),
    );
  }

  const chargeAmount =
    input.depositCents && input.depositCents > 0 ? input.depositCents : input.totalCents;
  if (chargeAmount > 0) {
    statements.push(
      createOrderChargeStatement(db, {
        tenantId: input.tenantId,
        contactId: input.contactId,
        conversationId: input.conversationId,
        orderId,
        subjectName: `Pedido #${orderNumber}`,
        amountCents: chargeAmount,
        method: input.paymentMethod as ChargeMethod,
      }),
    );
  }

  if (input.conversationId) {
    statements.push(
      db
        .prepare('DELETE FROM order_drafts WHERE tenant_id=?1 AND conversation_id=?2')
        .bind(input.tenantId, input.conversationId),
    );
  }

  await db.batch(statements);
  const created = await getOrderById(db, input.tenantId, orderId);
  if (!created) throw new Error('Pedido não encontrado após criação.');
  return created;
}

export async function updateOrderStatus(
  db: D1Database,
  tenantId: string,
  orderId: string,
  status: OrderStatus,
  actorId: number | null,
): Promise<OrderRecord | null> {
  const existing = await getOrderById(db, tenantId, orderId);
  if (!existing) return null;

  const markPaidOnDelivery =
    status === 'done' &&
    (existing.payment_method === 'cash' || existing.payment_method === 'card_on_delivery');

  const timestampColumn =
    status === 'preparing'
      ? ", prepared_at=COALESCE(prepared_at,datetime('now'))"
      : status === 'out' || status === 'ready'
        ? ", dispatched_at=COALESCE(dispatched_at,datetime('now'))"
        : status === 'done'
          ? ", completed_at=COALESCE(completed_at,datetime('now'))"
          : status === 'canceled'
            ? ", canceled_at=COALESCE(canceled_at,datetime('now'))"
            : '';

  const paymentUpdate = markPaidOnDelivery ? ", payment_status='paid'" : '';

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE orders SET status=?3, updated_at=datetime('now')${timestampColumn}${paymentUpdate}
         WHERE tenant_id=?1 AND id=?2`,
      )
      .bind(tenantId, orderId, status),
  ];

  if (status === 'canceled') {
    statements.push(
      discardSubjectChargesStatement(db, {
        tenantId,
        subjectType: 'order',
        subjectId: orderId,
      }),
    );
  }

  if (markPaidOnDelivery) {
    statements.push(
      confirmOrderDeliveryChargeStatement(db, {
        tenantId,
        orderId,
        actorId,
      }),
    );
  }

  await db.batch(statements);
  return getOrderById(db, tenantId, orderId);
}

export async function updateOrderPaymentStatus(
  db: D1Database,
  tenantId: string,
  orderId: string,
  paymentStatus: OrderPaymentStatus,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE orders SET payment_status=?3, updated_at=datetime('now') WHERE tenant_id=?1 AND id=?2`,
    )
    .bind(tenantId, orderId, paymentStatus)
    .run();
  return Boolean(result.meta.changes);
}

/** A última resposta da IA nesta conversa pediu o e-mail do cliente? */
export async function lastReplyAskedEmail(
  db: D1Database,
  tenantId: string,
  conversationId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT body FROM messages WHERE tenant_id=?1 AND conversation_id=?2 AND direction='out'
       ORDER BY id DESC LIMIT 1`,
    )
    .bind(tenantId, conversationId)
    .first<{ body: string | null }>();
  return /e-?mail/i.test(row?.body ?? '');
}
