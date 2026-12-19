import * as v from 'valibot';
import { defineRoute, responseOf } from './api-contract';
import { pixReceiptBody } from './pix-contract';

// Contratos, tipos e cálculos puros de Pedidos (vertical `orders`).
// Roda no Worker e no painel: não importe nada do backend.

export const ORDER_STATUSES = [
  'awaiting_payment',
  'new',
  'preparing',
  'out',
  'ready',
  'done',
  'canceled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_FULFILLMENT_TYPES = ['delivery', 'pickup'] as const;
export type OrderFulfillmentType = (typeof ORDER_FULFILLMENT_TYPES)[number];

export const ORDER_PAYMENT_METHODS = [
  'pix',
  'card_on_delivery',
  'cash',
  'link',
  'provider',
] as const;
export type OrderPaymentMethod = (typeof ORDER_PAYMENT_METHODS)[number];

export const ORDER_PAYMENT_STATUSES = ['pending', 'informed', 'paid', 'on_delivery'] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

export const OPTION_PRICING_RULES = ['sum', 'max', 'average'] as const;
export type OptionPricingRule = (typeof OPTION_PRICING_RULES)[number];

export interface OrderOption {
  id: string;
  group_id: string;
  name: string;
  price_cents: number;
  available: boolean;
  position: number;
}

export interface OrderOptionGroup {
  id: string;
  catalog_item_id: string;
  name: string;
  min_select: number;
  max_select: number;
  allow_half_and_half: boolean;
  pricing_rule: OptionPricingRule;
  position: number;
  options: OrderOption[];
}

export interface OrderDeliveryZone {
  id: string;
  name: string;
  fee_cents: number;
  estimated_minutes: number;
  active: boolean;
  position: number;
}

export interface OrdersAttendanceConfig {
  accepts_delivery: boolean;
  accepts_pickup: boolean;
  min_order_cents: number;
  prep_time_minutes: number;
  /** Dias e horários do negócio em texto; quem grava é a página Configurações. */
  order_hours: string;
  accepts_cash_change: boolean;
  accepts_pay_on_delivery: boolean;
  pix_key: string;
  pix_recipient_name: string;
  max_concurrent_orders: number | null;
  suggest_upsell: boolean;
  pre_order_enabled: boolean;
  pre_order_min_hours: number;
  pre_order_deposit_percent: number;
  allow_catalog_actions: boolean;
  updated_at?: string;
}

export interface SelectedOrderItemOption {
  group_id?: string;
  group_name: string;
  option_id?: string;
  option_name: string;
  price_cents: number;
  half?: boolean;
}

export interface OrderItemRecord {
  id: string;
  order_id: string;
  catalog_item_id: string | null;
  name: string;
  quantity: number;
  unit_price_cents: number;
  total_cents: number;
  options: SelectedOrderItemOption[];
  notes: string | null;
  position: number;
}

export interface OrderProofSummary {
  charge_id: string;
  charge_status: 'pending' | 'informed' | 'confirmed' | 'discarded' | 'expired';
  /** Serviço que recebeu (pagamento online); `null` quando o Pix é conferido à mão. */
  provider: 'mercadopago' | null;
  /** Link de pagamento ainda valendo, para mandar de novo. */
  payment_url: string | null;
  amount_cents: number | null;
  proof_reference: string | null;
  recipient_name: string | null;
  paid_at: string | null;
  warnings: string[];
}

export interface OrderRecord {
  id: string;
  order_number: number;
  contact_id: string | null;
  conversation_id: string | null;
  channel: 'whatsapp' | 'instagram' | 'manual' | null;
  customer_name: string | null;
  customer_phone: string | null;
  /** E-mail do contato (o cliente passou para o Pix). */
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
  /** `payment_expired`: o link de pagamento venceu sem pagamento. */
  cancel_reason: 'payment_expired' | null;
  items: OrderItemRecord[];
  proof: OrderProofSummary | null;
}

export function defaultOrdersAttendance(nicheTemplate?: string | null): OrdersAttendanceConfig {
  const isClothing = nicheTemplate === 'clothing_store';
  return {
    accepts_delivery: true,
    accepts_pickup: true,
    min_order_cents: 0,
    prep_time_minutes: 40,
    order_hours: '',
    accepts_cash_change: true,
    accepts_pay_on_delivery: true,
    pix_key: '',
    pix_recipient_name: '',
    max_concurrent_orders: null,
    suggest_upsell: !isClothing,
    pre_order_enabled: false,
    pre_order_min_hours: 24,
    pre_order_deposit_percent: 0,
    allow_catalog_actions: true,
  };
}

/** Calcula o acréscimo de preço de um grupo de opções, suportando meio-a-meio (maior valor, média ou soma). */
export function computeOptionGroupCents(
  rule: OptionPricingRule,
  optionPricesCents: readonly number[],
): number {
  if (!optionPricesCents.length) return 0;
  if (rule === 'max') return Math.max(...optionPricesCents);
  if (rule === 'average') {
    const sum = optionPricesCents.reduce((acc, value) => acc + value, 0);
    return Math.round(sum / optionPricesCents.length);
  }
  return optionPricesCents.reduce((acc, value) => acc + value, 0);
}

/** Próximo status natural no botão de um toque da operação. */
export function nextOrderStatus(
  status: OrderStatus,
  fulfillment: OrderFulfillmentType,
): OrderStatus | null {
  switch (status) {
    case 'new':
      return 'preparing';
    case 'preparing':
      return fulfillment === 'pickup' ? 'ready' : 'out';
    case 'out':
    case 'ready':
      return 'done';
    default:
      return null;
  }
}

export function orderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'awaiting_payment':
      return 'Esperando pagamento';
    case 'new':
      return 'Novo';
    case 'preparing':
      return 'Preparando';
    case 'out':
      return 'Saiu pra entrega';
    case 'ready':
      return 'Pronto pra retirada';
    case 'done':
      return 'Entregue';
    case 'canceled':
      return 'Cancelado';
  }
}

export function orderNextActionLabel(
  status: OrderStatus,
  fulfillment: OrderFulfillmentType,
): string | null {
  switch (status) {
    case 'new':
      return 'Começar preparo';
    case 'preparing':
      return fulfillment === 'pickup' ? 'Pronto pra retirada' : 'Saiu pra entrega';
    case 'out':
      return 'Marcar entregue';
    case 'ready':
      return 'Marcar retirado';
    default:
      return null;
  }
}

export function orderPaymentMethodLabel(method: OrderPaymentMethod): string {
  switch (method) {
    case 'pix':
      return 'Pix';
    case 'cash':
      return 'Dinheiro na entrega';
    case 'card_on_delivery':
      return 'Cartão na entrega';
    case 'link':
      return 'Link de pagamento';
    case 'provider':
      return 'Pagamento online';
  }
}

export function formatBrlCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0;
  const whole = Math.floor(safe / 100);
  const rem = String(safe % 100).padStart(2, '0');
  return `R$ ${whole.toLocaleString('pt-BR')},${rem}`;
}

// --- Schemas Valibot das rotas HTTP de Pedidos ---

const nonNegCents = v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(100_000_000));
const shortText = (max: number) => v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max));

/** Configurações e Atendimento gravam cada um a sua parte: o que não veio fica como está. */
export const ordersAttendanceBody = v.partial(
  v.strictObject({
    accepts_delivery: v.boolean(),
    accepts_pickup: v.boolean(),
    min_order_cents: nonNegCents,
    prep_time_minutes: v.pipe(v.number(), v.safeInteger(), v.minValue(5), v.maxValue(1440)),
    accepts_cash_change: v.boolean(),
    accepts_pay_on_delivery: v.boolean(),
    max_concurrent_orders: v.nullable(
      v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(500)),
    ),
    suggest_upsell: v.boolean(),
    pre_order_enabled: v.boolean(),
    pre_order_min_hours: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(720)),
    pre_order_deposit_percent: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(100)),
    allow_catalog_actions: v.boolean(),
  }),
);
export type OrdersAttendancePatch = v.InferOutput<typeof ordersAttendanceBody>;
export type OrdersAttendanceInput = Required<OrdersAttendancePatch>;

export const deliveryZoneBody = v.strictObject({
  name: shortText(120),
  fee_cents: nonNegCents,
  estimated_minutes: v.pipe(v.number(), v.safeInteger(), v.minValue(5), v.maxValue(720)),
  active: v.optional(v.boolean(), true),
});
export type DeliveryZoneInput = v.InferOutput<typeof deliveryZoneBody>;

export const optionInputSchema = v.strictObject({
  id: v.optional(v.string()),
  name: shortText(120),
  price_cents: nonNegCents,
  available: v.optional(v.boolean(), true),
});

export const optionGroupBody = v.strictObject({
  catalog_item_id: shortText(80),
  name: shortText(120),
  min_select: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(20)),
  max_select: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(20)),
  allow_half_and_half: v.optional(v.boolean(), false),
  pricing_rule: v.optional(v.picklist(OPTION_PRICING_RULES), 'sum'),
  options: v.pipe(v.array(optionInputSchema), v.minLength(1), v.maxLength(50)),
});
export type OptionGroupInput = v.InferOutput<typeof optionGroupBody>;

export const orderStatusBody = v.strictObject({
  status: v.picklist(ORDER_STATUSES),
});
export const manualOrderItemSchema = v.strictObject({
  catalog_item_id: v.nullish(v.string()),
  name: shortText(160),
  quantity: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(99)),
  unit_price_cents: nonNegCents,
  options: v.optional(
    v.array(
      v.strictObject({
        group_name: shortText(120),
        option_name: shortText(120),
        price_cents: nonNegCents,
        half: v.optional(v.boolean()),
      }),
    ),
    [],
  ),
  notes: v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(300))),
});

export const manualOrderBody = v.strictObject({
  customer_name: v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(120))),
  customer_phone: v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(40))),
  fulfillment_type: v.picklist(ORDER_FULFILLMENT_TYPES),
  delivery_zone_id: v.nullish(v.string()),
  delivery_address_text: v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(400))),
  scheduled_for: v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(64))),
  payment_method: v.picklist(ORDER_PAYMENT_METHODS),
  change_for_cents: v.nullish(nonNegCents),
  notes: v.nullish(v.pipe(v.string(), v.trim(), v.maxLength(500))),
  items: v.pipe(v.array(manualOrderItemSchema), v.minLength(1), v.maxLength(50)),
});
export type ManualOrderInput = v.InferOutput<typeof manualOrderBody>;

export interface OrdersAttendanceState {
  attendance: OrdersAttendanceConfig;
  configured: boolean;
  zones: OrderDeliveryZone[];
}

const bodyLimit = 64 * 1024;

export const orderRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/orders',
    query: v.object({ status: v.optional(v.picklist(ORDER_STATUSES)) }),
    response: responseOf<{ orders: OrderRecord[]; total: number }>(),
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/orders',
    body: manualOrderBody,
    bodyLimit,
    response: responseOf<{ order: OrderRecord }>(),
  }),
  setStatus: defineRoute({
    method: 'PATCH',
    path: '/api/orders/:id/status',
    body: orderStatusBody,
    bodyLimit,
    response: responseOf<{ order: OrderRecord }>(),
  }),
};

/** Ajustes de Pedidos: atendimento, regiões de entrega e opções do cardápio. */
export const orderSettingsRoutes = {
  attendance: defineRoute({
    method: 'GET',
    path: '/api/orders/attendance',
    response: responseOf<OrdersAttendanceState>(),
  }),
  saveAttendance: defineRoute({
    method: 'PUT',
    path: '/api/orders/attendance',
    body: ordersAttendanceBody,
    bodyLimit,
    response: responseOf<{ attendance: OrdersAttendanceConfig }>(),
  }),
  savePix: defineRoute({
    method: 'PATCH',
    path: '/api/orders/attendance/pix',
    body: pixReceiptBody,
    bodyLimit,
    response: responseOf<{ attendance: OrdersAttendanceConfig }>(),
  }),
  listZones: defineRoute({
    method: 'GET',
    path: '/api/orders/zones',
    response: responseOf<{ zones: OrderDeliveryZone[] }>(),
  }),
  createZone: defineRoute({
    method: 'POST',
    path: '/api/orders/zones',
    body: deliveryZoneBody,
    bodyLimit,
    response: responseOf<{ zone: OrderDeliveryZone }>(),
  }),
  updateZone: defineRoute({
    method: 'PATCH',
    path: '/api/orders/zones/:id',
    body: deliveryZoneBody,
    bodyLimit,
    response: responseOf<{ zone: OrderDeliveryZone }>(),
  }),
  removeZone: defineRoute({
    method: 'DELETE',
    path: '/api/orders/zones/:id',
    response: responseOf<{ ok: true }>(),
  }),
  listOptions: defineRoute({
    method: 'GET',
    path: '/api/orders/options',
    query: v.object({ catalog_item_id: v.optional(v.string()) }),
    response: responseOf<{ groups: OrderOptionGroup[] }>(),
  }),
  createOptions: defineRoute({
    method: 'POST',
    path: '/api/orders/options',
    body: optionGroupBody,
    bodyLimit,
    response: responseOf<{ group: OrderOptionGroup }>(),
  }),
  updateOptions: defineRoute({
    method: 'PATCH',
    path: '/api/orders/options/:id',
    body: optionGroupBody,
    bodyLimit,
    response: responseOf<{ group: OrderOptionGroup }>(),
  }),
  removeOptions: defineRoute({
    method: 'DELETE',
    path: '/api/orders/options/:id',
    response: responseOf<{ ok: true }>(),
  }),
};
