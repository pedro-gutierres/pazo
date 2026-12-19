import { AppError } from '../../shared/errors';
import type { PaymentSubjectInfo } from '../../shared/online-payment-contract';
import { orderPaymentItems } from './orders-payment-items';
import {
  computeOptionGroupCents,
  type DeliveryZoneInput,
  type ManualOrderInput,
  type OptionGroupInput,
  type OrderDeliveryZone,
  type OrderOptionGroup,
  type OrderPaymentStatus,
  type OrderRecord,
  type OrdersAttendanceConfig,
  type OrdersAttendancePatch,
  type OrderStatus,
} from '../../shared/orders-contract';
import {
  createDeliveryZone,
  deleteDeliveryZone,
  deleteOptionGroup,
  getOrdersAttendance,
  listDeliveryZones,
  listOptionGroups,
  saveOptionGroup,
  seedOrdersAttendanceStatement,
  updateDeliveryZone,
  upsertOrdersAttendance,
} from './orders-config-repo';
import { getOrderById, insertOrderWithCharge, listOrders, updateOrderStatus } from './orders-repo';
import { settleOrderPayment } from './orders-payments-repo';

export { seedOrdersAttendanceStatement };

export async function getOrdersAttendanceState(
  db: D1Database,
  tenantId: string,
  nicheTemplate?: string | null,
) {
  const [{ config, configured }, zones] = await Promise.all([
    getOrdersAttendance(db, tenantId, nicheTemplate),
    listDeliveryZones(db, tenantId),
  ]);
  return { attendance: config, configured, zones };
}

export async function saveOrdersAttendanceConfig(
  db: D1Database,
  tenantId: string,
  patch: OrdersAttendancePatch,
  nicheTemplate?: string | null,
): Promise<OrdersAttendanceConfig> {
  const { config } = await getOrdersAttendance(db, tenantId, nicheTemplate);
  const input = { ...config, ...patch };
  if (!input.accepts_delivery && !input.accepts_pickup) {
    throw new AppError(400, undefined, 'Escolha pelo menos entrega ou retirada no local.');
  }
  return upsertOrdersAttendance(db, tenantId, input);
}

export async function listOrdersDeliveryZones(
  db: D1Database,
  tenantId: string,
): Promise<OrderDeliveryZone[]> {
  return listDeliveryZones(db, tenantId);
}

export async function saveOrdersDeliveryZone(
  db: D1Database,
  tenantId: string,
  input: DeliveryZoneInput,
  zoneId?: string,
): Promise<OrderDeliveryZone> {
  if (zoneId) {
    const updated = await updateDeliveryZone(db, tenantId, zoneId, input);
    if (!updated) throw new AppError(404, undefined, 'Bairro ou região de entrega não encontrado.');
    return updated;
  }
  return createDeliveryZone(db, tenantId, input);
}

export async function removeOrdersDeliveryZone(
  db: D1Database,
  tenantId: string,
  zoneId: string,
): Promise<{ ok: true }> {
  const removed = await deleteDeliveryZone(db, tenantId, zoneId);
  if (!removed) throw new AppError(404, undefined, 'Bairro ou região de entrega não encontrado.');
  return { ok: true };
}

export async function listMenuOptionGroups(
  db: D1Database,
  tenantId: string,
  catalogItemId?: string,
): Promise<OrderOptionGroup[]> {
  return listOptionGroups(db, tenantId, catalogItemId);
}

export async function saveMenuOptionGroup(
  db: D1Database,
  tenantId: string,
  input: OptionGroupInput,
  groupId?: string,
): Promise<OrderOptionGroup> {
  if (input.min_select > input.max_select) {
    throw new AppError(400, undefined, 'O mínimo de escolhas não pode ser maior que o máximo.');
  }
  if (input.allow_half_and_half && input.max_select < 2) {
    throw new AppError(400, undefined, 'Para aceitar meio a meio, permita pelo menos 2 escolhas.');
  }
  return saveOptionGroup(db, tenantId, input, groupId);
}

export async function removeMenuOptionGroup(
  db: D1Database,
  tenantId: string,
  groupId: string,
): Promise<{ ok: true }> {
  const removed = await deleteOptionGroup(db, tenantId, groupId);
  if (!removed) throw new AppError(404, undefined, 'Grupo de opções não encontrado.');
  return { ok: true };
}

export async function listWorkspaceOrders(db: D1Database, tenantId: string, status?: OrderStatus) {
  return listOrders(db, tenantId, status);
}

export async function createManualOrder(
  db: D1Database,
  tenantId: string,
  input: ManualOrderInput,
): Promise<OrderRecord> {
  let deliveryZoneId: string | null = null;
  let deliveryZoneName: string | null = null;
  let deliveryFeeCents = 0;

  if (input.fulfillment_type === 'delivery') {
    if (!input.delivery_address_text?.trim()) {
      throw new AppError(400, undefined, 'Informe o endereço de entrega.');
    }
    if (input.delivery_zone_id) {
      const zones = await listDeliveryZones(db, tenantId);
      const zone = zones.find((z) => z.id === input.delivery_zone_id);
      if (!zone) throw new AppError(404, undefined, 'Região de entrega não encontrada.');
      deliveryZoneId = zone.id;
      deliveryZoneName = zone.name;
      deliveryFeeCents = zone.fee_cents;
    }
  }

  const normalizedItems = input.items.map((item) => {
    const optionsCents = computeOptionGroupCents(
      'sum',
      item.options.map((opt) => opt.price_cents),
    );
    const unitPriceCents = item.unit_price_cents + optionsCents;
    return {
      catalogItemId: item.catalog_item_id ?? null,
      name: item.name,
      quantity: item.quantity,
      unitPriceCents,
      totalCents: unitPriceCents * item.quantity,
      options: item.options,
      notes: item.notes ?? null,
    };
  });

  const subtotalCents = normalizedItems.reduce((sum, item) => sum + item.totalCents, 0);
  const totalCents = subtotalCents + deliveryFeeCents;

  if (
    input.payment_method === 'cash' &&
    input.change_for_cents != null &&
    input.change_for_cents > 0 &&
    input.change_for_cents < totalCents
  ) {
    throw new AppError(400, undefined, 'O valor para troco precisa ser maior ou igual ao total.');
  }

  const paymentStatus: OrderPaymentStatus =
    input.payment_method === 'cash' || input.payment_method === 'card_on_delivery'
      ? 'on_delivery'
      : 'pending';

  return insertOrderWithCharge(db, {
    tenantId,
    contactId: null,
    conversationId: null,
    channel: 'manual',
    customerName: input.customer_name?.trim() || null,
    customerPhone: input.customer_phone?.trim() || null,
    fulfillmentType: input.fulfillment_type,
    deliveryZoneId,
    deliveryZoneName,
    deliveryAddressId: null,
    deliveryAddressText: input.delivery_address_text?.trim() || null,
    scheduledFor: input.scheduled_for?.trim() || null,
    subtotalCents,
    deliveryFeeCents,
    totalCents,
    paymentMethod: input.payment_method,
    paymentStatus,
    changeForCents: input.change_for_cents ?? null,
    depositCents: null,
    notes: input.notes?.trim() || null,
    items: normalizedItems,
  });
}

export async function advanceOrderStatus(
  db: D1Database,
  tenantId: string,
  orderId: string,
  status: OrderStatus,
  actorId: number | null,
): Promise<OrderRecord> {
  const existing = await getOrderById(db, tenantId, orderId);
  if (!existing) throw new AppError(404, undefined, 'Pedido não encontrado.');
  if (existing.status === 'canceled' && status !== 'canceled') {
    throw new AppError(409, undefined, 'Pedidos cancelados não podem voltar para preparo.');
  }
  const updated = await updateOrderStatus(db, tenantId, orderId, status, actorId);
  if (!updated) throw new AppError(404, undefined, 'Pedido não encontrado.');
  return updated;
}

/** A cobrança do pedido foi resolvida (pelo dono ou pelo pagamento online). */
export async function settleOrderCharge(
  db: D1Database,
  tenantId: string,
  orderId: string,
  outcome: 'paid' | 'pending' | 'expired',
): Promise<boolean> {
  return settleOrderPayment(db, tenantId, orderId, outcome);
}

/** Pedido ainda sem pagamento que pode receber um link (Pix ou link, nem cancelado nem entregue). */
export async function orderPaymentSubject(
  db: D1Database,
  tenantId: string,
  orderId: string,
): Promise<PaymentSubjectInfo | null> {
  const order = await getOrderById(db, tenantId, orderId);
  if (order?.payment_status !== 'pending') return null;
  if (order.status === 'canceled' || order.status === 'done') return null;
  if (order.payment_method === 'cash' || order.payment_method === 'card_on_delivery') return null;
  const amountCents =
    order.deposit_cents && order.deposit_cents > 0 ? order.deposit_cents : order.total_cents;
  if (amountCents <= 0) return null;
  const subjectName = `Pedido #${order.order_number}`;
  return {
    subjectName,
    amountCents,
    contactId: order.contact_id,
    conversationId: order.conversation_id,
    items: orderPaymentItems(order.items, order.delivery_fee_cents, subjectName),
  };
}
