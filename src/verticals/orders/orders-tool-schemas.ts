import {
  computeOptionGroupCents,
  formatBrlCents,
  orderPaymentMethodLabel,
  type OrderDeliveryZone,
  type OrderFulfillmentType,
  type OrderOptionGroup,
  type OrderPaymentMethod,
  type SelectedOrderItemOption,
} from '../../shared/orders-contract';
import type { CatalogItem } from '../../shared/types';
import type { VerticalAiToolSpec } from '../../shared/vertical-contract';
import type { OrderDraftRecord } from './orders-repo';

export function normOrderText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function cleanOrderStr(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function matchCatalogItem(catalog: readonly CatalogItem[], id?: string, name?: string) {
  const active = catalog.filter(
    (item) => item.id && item.checked !== false && item.kind !== 'service',
  );
  if (id) {
    const byId = active.find((item) => item.id === id);
    if (byId) return byId;
  }
  const q = normOrderText(name);
  if (!q) return undefined;
  return (
    active.find((item) => normOrderText(item.name) === q) ??
    active.find(
      (item) => normOrderText(item.name).includes(q) || q.includes(normOrderText(item.name)),
    )
  );
}

export function matchDeliveryZone(zones: readonly OrderDeliveryZone[], zoneInput?: string | null) {
  const q = normOrderText(zoneInput);
  if (!q) return undefined;
  return (
    zones.find((z) => z.id === zoneInput) ??
    zones.find((z) => normOrderText(z.name) === q) ??
    zones.find((z) => normOrderText(z.name).includes(q) || q.includes(normOrderText(z.name)))
  );
}

export function emptyOrderDraft(): OrderDraftRecord {
  return {
    items: [],
    fulfillment_type: 'delivery',
    delivery_zone_id: null,
    delivery_address_id: null,
    delivery_address_text: null,
    scheduled_for: null,
    payment_method: null,
    change_for_cents: null,
    notes: null,
  };
}

interface RawOrderItemInput {
  catalog_item_id?: unknown;
  item_name?: unknown;
  quantity?: unknown;
  selected_options?: unknown;
  notes?: unknown;
}

export function buildValidatedOrderItems(
  rawItems: unknown,
  catalog: readonly CatalogItem[],
  allGroups: readonly OrderOptionGroup[],
): { ok: true; items: OrderDraftRecord['items'] } | { ok: false; error: string; message: string } {
  if (!Array.isArray(rawItems) || !rawItems.length) {
    return {
      ok: false,
      error: 'empty_items',
      message: 'Informe pelo menos um item do cardápio para montar o pedido.',
    };
  }
  const built: OrderDraftRecord['items'] = [];

  for (const entry of rawItems.slice(0, 40) as RawOrderItemInput[]) {
    if (!entry || typeof entry !== 'object') continue;
    const itemId = cleanOrderStr(entry.catalog_item_id, 80);
    const itemName = cleanOrderStr(entry.item_name, 160);
    const catalogItem = matchCatalogItem(catalog, itemId, itemName);
    if (!catalogItem?.id) {
      return {
        ok: false,
        error: 'item_not_found',
        message: `Não encontrei "${itemName || itemId}" disponível no cardápio. Consulte o cardápio antes.`,
      };
    }

    const quantity =
      typeof entry.quantity === 'number' && Number.isInteger(entry.quantity) && entry.quantity > 0
        ? Math.min(entry.quantity, 99)
        : 1;

    const itemGroups = allGroups.filter((g) => g.catalog_item_id === catalogItem.id);
    const rawOptions = Array.isArray(entry.selected_options) ? entry.selected_options : [];
    const selectedByGroup = new Map<
      string,
      Array<{ group: OrderOptionGroup; opt: OrderOptionGroup['options'][number]; half: boolean }>
    >();

    for (const rawOpt of rawOptions) {
      if (!rawOpt || typeof rawOpt !== 'object') continue;
      const rec = rawOpt as Record<string, unknown>;
      const optId = cleanOrderStr(rec.option_id, 80);
      const optName = normOrderText(rec.option_name);
      const groupName = normOrderText(rec.group_name);
      const half = rec.half === true;

      let matchedGroup: OrderOptionGroup | undefined;
      let matchedOpt: OrderOptionGroup['options'][number] | undefined;

      for (const group of itemGroups) {
        if (
          groupName &&
          normOrderText(group.name) !== groupName &&
          !normOrderText(group.name).includes(groupName)
        ) {
          continue;
        }
        const opt = group.options.find(
          (o) =>
            o.available &&
            ((optId && o.id === optId) ||
              (optName &&
                (normOrderText(o.name) === optName || normOrderText(o.name).includes(optName)))),
        );
        if (opt) {
          matchedGroup = group;
          matchedOpt = opt;
          break;
        }
      }

      if (!matchedGroup || !matchedOpt) {
        return {
          ok: false,
          error: 'option_not_found',
          message: `A opção "${cleanOrderStr(rec.option_name, 80) || optId}" não está disponível para ${catalogItem.name}.`,
        };
      }
      if (half && !matchedGroup.allow_half_and_half) {
        return {
          ok: false,
          error: 'half_not_allowed',
          message: `${catalogItem.name} não aceita meio a meio no grupo ${matchedGroup.name}.`,
        };
      }
      const list = selectedByGroup.get(matchedGroup.id) ?? [];
      list.push({ group: matchedGroup, opt: matchedOpt, half });
      selectedByGroup.set(matchedGroup.id, list);
    }

    const selectedOptions: SelectedOrderItemOption[] = [];
    let optionsTotalCents = 0;

    for (const group of itemGroups) {
      const picks = selectedByGroup.get(group.id) ?? [];
      if (picks.length < group.min_select) {
        return {
          ok: false,
          error: 'missing_required_option',
          message: `Para ${catalogItem.name}, falta escolher pelo menos ${group.min_select} opção em "${group.name}".`,
        };
      }
      if (picks.length > group.max_select) {
        return {
          ok: false,
          error: 'too_many_options',
          message: `Em "${group.name}" de ${catalogItem.name}, o máximo é ${group.max_select} opção(ões).`,
        };
      }
      if (picks.length) {
        optionsTotalCents += computeOptionGroupCents(
          group.pricing_rule,
          picks.map((p) => p.opt.price_cents),
        );
        const isHalf = group.allow_half_and_half && picks.length >= 2;
        for (const pick of picks) {
          selectedOptions.push({
            group_id: group.id,
            group_name: group.name,
            option_id: pick.opt.id,
            option_name: pick.opt.name,
            price_cents: pick.opt.price_cents,
            ...(isHalf || pick.half ? { half: true } : {}),
          });
        }
      }
    }

    const basePriceCents =
      typeof catalogItem.price_cents === 'number' && catalogItem.price_cents > 0
        ? catalogItem.price_cents
        : 0;
    const unitPriceCents = basePriceCents + optionsTotalCents;

    built.push({
      catalog_item_id: catalogItem.id,
      name: catalogItem.name,
      quantity,
      unit_price_cents: unitPriceCents,
      total_cents: unitPriceCents * quantity,
      options: selectedOptions,
      notes: cleanOrderStr(entry.notes, 300) || null,
    });
  }

  return { ok: true, items: built };
}

export function formatOrderCartSummary(
  items: OrderDraftRecord['items'],
  fulfillment: OrderFulfillmentType,
  zone: OrderDeliveryZone | undefined,
  paymentMethod: OrderPaymentMethod | null,
  changeForCents: number | null,
  depositCents: number | null,
) {
  const subtotalCents = items.reduce((sum, i) => sum + i.total_cents, 0);
  const deliveryFeeCents = fulfillment === 'delivery' ? (zone?.fee_cents ?? 0) : 0;
  const totalCents = subtotalCents + deliveryFeeCents;
  const lines = items.map((item) => {
    const opts = item.options.length
      ? ` (${item.options.map((o) => (o.half ? `½ ${o.option_name}` : o.option_name)).join(', ')})`
      : '';
    const note = item.notes ? ` [${item.notes}]` : '';
    return `${item.quantity}x ${item.name}${opts}${note} — ${formatBrlCents(item.total_cents)}`;
  });
  if (fulfillment === 'delivery') {
    lines.push(
      `Entrega${zone ? ` (${zone.name})` : ''}: ${deliveryFeeCents > 0 ? formatBrlCents(deliveryFeeCents) : 'Grátis'}`,
    );
  } else {
    lines.push('Retirada no local');
  }
  lines.push(`Total: ${formatBrlCents(totalCents)}`);
  if (depositCents && depositCents > 0) {
    lines.push(`Sinal para confirmar encomenda: ${formatBrlCents(depositCents)}`);
  }
  if (paymentMethod) {
    lines.push(`Pagamento: ${orderPaymentMethodLabel(paymentMethod)}`);
  }
  if (paymentMethod === 'cash' && changeForCents && changeForCents > totalCents) {
    lines.push(
      `Troco para ${formatBrlCents(changeForCents)} (levar ${formatBrlCents(changeForCents - totalCents)})`,
    );
  }
  return {
    subtotal_cents: subtotalCents,
    delivery_fee_cents: deliveryFeeCents,
    total_cents: totalCents,
    summary_text: lines.join('\n'),
  };
}

export const ORDERS_AI_TOOLS: readonly VerticalAiToolSpec[] = [
  {
    name: 'ver_cardapio',
    description:
      'Consulta o cardápio ativo do negócio com preços, tamanhos, sabores, meio a meio, bordas, adicionais, bairros de entrega e regras de pedido.',
    schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Termo de busca opcional (ex.: pizza, coca, açaí).' },
        category: { type: 'string', description: 'Categoria opcional (ex.: Pizzas, Bebidas).' },
      },
    },
  },
  {
    name: 'montar_pedido',
    description:
      'Monta ou altera os itens do pedido do cliente validando cardápio, sabores, meio a meio e adicionais no servidor.',
    schema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['replace', 'add', 'clear'],
          description: 'replace substitui o carrinho, add soma itens, clear limpa o carrinho.',
        },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              catalog_item_id: { type: 'string' },
              item_name: { type: 'string' },
              quantity: { type: 'number' },
              selected_options: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    group_name: { type: 'string' },
                    option_id: { type: 'string' },
                    option_name: { type: 'string' },
                    half: { type: 'boolean' },
                  },
                },
              },
              notes: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'definir_endereco_pedido',
    description:
      'Lista endereços salvos do cliente ou registra/confirma o endereço de entrega, verificando se o bairro está na área atendida e a taxa.',
    schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'set'] },
        address_id: { type: 'string', description: 'ID de endereço salvo escolhido pelo cliente.' },
        street: { type: 'string' },
        number: { type: 'string' },
        complement: { type: 'string' },
        neighborhood: { type: 'string', description: 'Bairro para conferir taxa de entrega.' },
        city: { type: 'string' },
        reference: { type: 'string' },
      },
    },
  },
  {
    name: 'calcular_total_pedido',
    description:
      'Calcula o total oficial do pedido com taxa de entrega, pedido mínimo, sinal de encomenda e troco para mostrar o resumo ao cliente antes de fechar.',
    schema: {
      type: 'object',
      properties: {
        fulfillment_type: { type: 'string', enum: ['delivery', 'pickup'] },
        delivery_zone: { type: 'string', description: 'Nome do bairro ou ID da região.' },
        payment_method: {
          type: 'string',
          enum: ['pix', 'cash', 'card_on_delivery', 'link'],
        },
        change_for_cents: {
          type: 'number',
          description:
            'Valor em centavos para troco quando pagamento for dinheiro (ex.: 10000 = R$ 100,00).',
        },
        scheduled_for: {
          type: 'string',
          description: 'Data e hora de entrega para encomendas (YYYY-MM-DD HH:MM).',
        },
        items: { type: 'array', items: { type: 'object' } },
      },
    },
  },
  {
    name: 'fechar_pedido',
    description:
      'Registra o pedido após o cliente confirmar o resumo (itens, entrega/retirada, endereço e pagamento). Retorna o número do pedido e instruções de pagamento.',
    schema: {
      type: 'object',
      properties: {
        customer_name: { type: 'string' },
        customer_phone: { type: 'string' },
        fulfillment_type: { type: 'string', enum: ['delivery', 'pickup'] },
        delivery_zone: { type: 'string' },
        delivery_address_text: { type: 'string' },
        payment_method: {
          type: 'string',
          enum: ['pix', 'cash', 'card_on_delivery', 'link'],
        },
        change_for_cents: { type: 'number' },
        scheduled_for: { type: 'string' },
        notes: { type: 'string' },
        customer_email: {
          type: 'string',
          description: 'E-mail que o cliente escreveu, só quando fechar_pedido pedir.',
        },
        email_declined: {
          type: 'boolean',
          description:
            'true só quando você pediu o e-mail e o cliente respondeu que não quer passar.',
        },
        items: { type: 'array', items: { type: 'object' } },
      },
    },
  },
  {
    name: 'registrar_comprovante_pagamento',
    description:
      'Registra um comprovante de pagamento enviado pelo cliente (valor, recebedor, data e código da transação), conferindo com o pedido e códigos já usados. Marca como informado; NUNCA diga que foi confirmado.',
    schema: {
      type: 'object',
      properties: {
        order_id: {
          type: 'string',
          description: 'ID do pedido (opcional; usa o último pedido aberto da conversa).',
        },
        is_receipt: {
          type: 'boolean',
          description: 'true se a imagem/mensagem for comprovante de pagamento.',
        },
        amount_cents: { type: 'number', description: 'Valor lido no comprovante em centavos.' },
        recipient_name: {
          type: 'string',
          description: 'Nome do recebedor visível no comprovante.',
        },
        paid_at: {
          type: 'string',
          description: 'Data/hora do pagamento no comprovante (ISO ou YYYY-MM-DD HH:MM).',
        },
        reference_code: { type: 'string', description: 'Código E2E ou autenticação da transação.' },
        notes: { type: 'string' },
      },
      required: ['is_receipt'],
    },
  },
];
