import * as v from 'valibot';
import { formatBrlCents, type OrdersAttendanceConfig } from '../../shared/orders-contract';
import {
  VERTICAL_CLIENT_REGISTRY,
  type VerticalDefinition,
  type VerticalPromptContext,
} from '../../shared/vertical-contract';
import {
  ordersCatalogReferenceSql,
  ordersConfiguredSql,
  ordersSelectionJsonSql,
  saveOrdersHours,
  saveOrdersPix,
} from './orders-config-repo';
import {
  advanceOrderStatus,
  createManualOrder,
  getOrdersAttendanceState,
  listMenuOptionGroups,
  listOrdersDeliveryZones,
  listWorkspaceOrders,
  removeMenuOptionGroup,
  removeOrdersDeliveryZone,
  saveMenuOptionGroup,
  saveOrdersAttendanceConfig,
  saveOrdersDeliveryZone,
  seedOrdersAttendanceStatement,
  settleOrderCharge,
  orderPaymentSubject,
} from './orders-service';
import { executeOrdersTool, ORDERS_AI_TOOLS } from './orders-tools';

export {
  advanceOrderStatus,
  createManualOrder,
  getOrdersAttendanceState,
  listMenuOptionGroups,
  listOrdersDeliveryZones,
  listWorkspaceOrders,
  removeMenuOptionGroup,
  removeOrdersDeliveryZone,
  saveMenuOptionGroup,
  saveOrdersAttendanceConfig,
  saveOrdersDeliveryZone,
  saveOrdersHours,
  saveOrdersPix,
  seedOrdersAttendanceStatement,
  settleOrderCharge,
  orderPaymentSubject,
};

function buildOrdersPromptInstructions(ctx: VerticalPromptContext): string {
  const cfg = ctx.attendanceConfig as Partial<OrdersAttendanceConfig>;
  const lines: string[] = [
    `Conduza o ${ctx.vocabulary.customerSingular} na montagem do pedido usando o ${ctx.vocabulary.catalogLabel.toLowerCase()} oficial.`,
    '- Sempre consulte ver_cardapio antes de informar preços, sabores, tamanhos, bordas, adicionais ou taxas de entrega.',
    '- Use montar_pedido para registrar ou alterar os itens (incluindo meio a meio e adicionais) e calcular_total_pedido para obter o valor exato.',
    '- Antes de chamar fechar_pedido, envie o resumo completo (itens, endereço ou retirada, taxa, total, forma de pagamento e troco se dinheiro) e peça confirmação.',
    '- Quando o cliente enviar um comprovante de pagamento, leia valor, recebedor, data e código e chame registrar_comprovante_pagamento. NUNCA diga que o pagamento foi confirmado — diga que o responsável vai conferir.',
  ];

  if (cfg.accepts_delivery && cfg.accepts_pickup) {
    lines.push(
      '- Ofereça entrega ou retirada no local. Para entrega, confirme o endereço com definir_endereco_pedido.',
    );
  } else if (cfg.accepts_delivery) {
    lines.push(
      '- Atendemos apenas por entrega. Sempre confirme o endereço e o bairro com definir_endereco_pedido.',
    );
  } else if (cfg.accepts_pickup) {
    lines.push('- Atendemos apenas com retirada no local.');
  }

  if (typeof cfg.min_order_cents === 'number' && cfg.min_order_cents > 0) {
    lines.push(`- Pedido mínimo: ${formatBrlCents(cfg.min_order_cents)}.`);
  }
  if (typeof cfg.prep_time_minutes === 'number' && cfg.prep_time_minutes > 0) {
    lines.push(`- Tempo médio de preparo: ${cfg.prep_time_minutes} minutos.`);
  }
  if (typeof cfg.order_hours === 'string' && cfg.order_hours.trim()) {
    lines.push(
      `- Horário de pedidos: ${cfg.order_hours.trim()}. Fora deste horário, avise o cliente e informe quando retomamos${cfg.pre_order_enabled ? ' ou ofereça agendar a encomenda' : ''}.`,
    );
  }
  if (cfg.accepts_pay_on_delivery) {
    lines.push(
      `- Formas de pagamento: Pix${cfg.pix_key ? ` (chave: ${cfg.pix_key})` : ''} ou na entrega (cartão ou dinheiro${cfg.accepts_cash_change ? '; pergunte se precisa de troco' : ''}).`,
    );
  } else {
    lines.push(`- Pagamento antecipado via Pix${cfg.pix_key ? ` (chave: ${cfg.pix_key})` : ''}.`);
  }
  lines.push(
    '- No Pix, só mande chave ou código depois de fechar_pedido: ele diz como cobrar este pedido.',
  );
  if (cfg.pre_order_enabled) {
    const deposit =
      typeof cfg.pre_order_deposit_percent === 'number' && cfg.pre_order_deposit_percent > 0
        ? ` com sinal de ${cfg.pre_order_deposit_percent}%`
        : '';
    lines.push(
      `- Encomendas: pergunte a data e horário de entrega (antecedência mínima de ${cfg.pre_order_min_hours ?? 24}h${deposit}).`,
    );
  }
  if (cfg.suggest_upsell) {
    lines.push(
      '- Quando fizer sentido antes de fechar, sugira gentilmente uma bebida ou acompanhamento do cardápio.',
    );
  }
  return lines.join('\n');
}

export const ordersAttendanceSchema = v.object({
  accepts_delivery: v.optional(v.boolean(), true),
  accepts_pickup: v.optional(v.boolean(), true),
  min_order_cents: v.optional(v.number(), 0),
  prep_time_minutes: v.optional(v.number(), 40),
  order_hours: v.optional(v.string(), ''),
  accepts_cash_change: v.optional(v.boolean(), true),
  accepts_pay_on_delivery: v.optional(v.boolean(), true),
  pix_key: v.optional(v.string(), ''),
  pix_recipient_name: v.optional(v.string(), ''),
  max_concurrent_orders: v.optional(v.nullable(v.number()), null),
  suggest_upsell: v.optional(v.boolean(), true),
  pre_order_enabled: v.optional(v.boolean(), false),
  pre_order_min_hours: v.optional(v.number(), 24),
  pre_order_deposit_percent: v.optional(v.number(), 0),
  allow_catalog_actions: v.optional(v.boolean(), true),
});

export const ordersVertical: VerticalDefinition = {
  ...VERTICAL_CLIENT_REGISTRY.orders,
  attendanceSchema: ordersAttendanceSchema,
  aiTools: ORDERS_AI_TOOLS,
  buildPromptInstructions: buildOrdersPromptInstructions,
  readinessItems: ['catalog_menu', 'delivery_zones', 'channel_connected'],
  catalog: {
    buildDetailStatements: () => [],
    referencingSql: () => ordersCatalogReferenceSql,
  },
  attendance: {
    selectionSql: ordersSelectionJsonSql,
    configuredSql: ordersConfiguredSql,
  },
  executeTool: executeOrdersTool,
};
export { eraseOrdersBusiness } from './orders-erase-repo';
