import {
  formatBrlCents,
  type OrderFulfillmentType,
  type OrderOptionGroup,
  type OrderPaymentMethod,
  type OrderPaymentStatus,
} from '../../shared/orders-contract';
import { getContactById, normalizeContactEmail, updateContactEmailStatement } from '../../contacts';
import { onlinePaymentPayload, onlinePixPayload } from '../../shared/online-payment-contract';
import type { VerticalToolContext, VerticalToolOutcome } from '../../shared/vertical-contract';
import { getOrdersAttendance, listDeliveryZones, listOptionGroups } from './orders-config-repo';
import {
  countActiveOrders,
  getOrderDraft,
  insertOrderWithCharge,
  saveOrderDraft,
  type OrderDraftRecord,
} from './orders-repo';
import { releaseAwaitingOrder } from './orders-payments-repo';
import { handleOrderAddressTool, handleOrderReceiptTool } from './orders-tool-handlers';
import {
  buildValidatedOrderItems,
  cleanOrderStr,
  emptyOrderDraft,
  formatOrderCartSummary,
  matchDeliveryZone,
  normOrderText,
  ORDERS_AI_TOOLS,
} from './orders-tool-schemas';

export { ORDERS_AI_TOOLS };

export async function executeOrdersTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: VerticalToolContext,
): Promise<VerticalToolOutcome | null> {
  if (!ORDERS_AI_TOOLS.some((t) => t.name === toolName)) return null;

  const catalog = ctx.catalog ?? [];
  const [{ config: attendance }, zones, allGroups] = await Promise.all([
    getOrdersAttendance(ctx.db, ctx.tenantId),
    listDeliveryZones(ctx.db, ctx.tenantId, true),
    listOptionGroups(ctx.db, ctx.tenantId),
  ]);

  if (toolName === 'ver_cardapio') {
    const query = normOrderText(args.query);
    const category = normOrderText(args.category);
    const activeItems = catalog.filter((item) => {
      if (!item.id || item.checked === false || item.kind === 'service') return false;
      if (category && normOrderText(item.category) !== category) return false;
      if (
        query &&
        !normOrderText(item.name).includes(query) &&
        !normOrderText(item.note).includes(query)
      ) {
        return false;
      }
      return true;
    });
    const groupsByItem = new Map<string, OrderOptionGroup[]>();
    for (const group of allGroups) {
      const list = groupsByItem.get(group.catalog_item_id) ?? [];
      list.push(group);
      groupsByItem.set(group.catalog_item_id, list);
    }
    return {
      payload: {
        ok: true,
        items: activeItems.map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category ?? null,
          description: item.note ?? null,
          price_cents: item.price_cents ?? null,
          price_formatted:
            typeof item.price_cents === 'number' && item.price_cents > 0
              ? formatBrlCents(item.price_cents)
              : 'Conforme opções',
          option_groups: (groupsByItem.get(item.id!) ?? []).map((g) => ({
            id: g.id,
            name: g.name,
            min_select: g.min_select,
            max_select: g.max_select,
            allow_half_and_half: g.allow_half_and_half,
            pricing_rule: g.pricing_rule,
            options: g.options
              .filter((o) => o.available)
              .map((o) => ({
                id: o.id,
                name: o.name,
                price_cents: o.price_cents,
                price_formatted: o.price_cents > 0 ? formatBrlCents(o.price_cents) : 'Incluso',
              })),
          })),
        })),
        delivery_zones: zones.map((z) => ({
          id: z.id,
          name: z.name,
          fee_cents: z.fee_cents,
          fee_formatted: z.fee_cents > 0 ? formatBrlCents(z.fee_cents) : 'Grátis',
          estimated_minutes: z.estimated_minutes,
        })),
        rules: {
          accepts_delivery: attendance.accepts_delivery,
          accepts_pickup: attendance.accepts_pickup,
          min_order_cents: attendance.min_order_cents,
          prep_time_minutes: attendance.prep_time_minutes,
          order_hours: attendance.order_hours || null,
          accepts_pay_on_delivery: attendance.accepts_pay_on_delivery,
          accepts_cash_change: attendance.accepts_cash_change,
          pre_order_enabled: attendance.pre_order_enabled,
          pre_order_min_hours: attendance.pre_order_min_hours,
          pre_order_deposit_percent: attendance.pre_order_deposit_percent,
        },
      },
    };
  }

  const currentDraft =
    ctx.mode === 'production' && ctx.conversationId
      ? ((await getOrderDraft(ctx.db, ctx.tenantId, ctx.conversationId)) ?? emptyOrderDraft())
      : emptyOrderDraft();

  if (toolName === 'montar_pedido') {
    const mode = args.mode === 'add' || args.mode === 'clear' ? args.mode : 'replace';
    if (mode === 'clear') {
      const cleared = { ...currentDraft, items: [] };
      if (ctx.mode === 'production' && ctx.conversationId) {
        await saveOrderDraft(ctx.db, ctx.tenantId, ctx.conversationId, cleared);
      }
      return { payload: { ok: true, items: [], subtotal_cents: 0 } };
    }
    const validated = buildValidatedOrderItems(args.items, catalog, allGroups);
    if (!validated.ok) return { isError: true, payload: validated };
    const nextItems =
      mode === 'add' ? [...currentDraft.items, ...validated.items] : validated.items;
    const nextDraft = { ...currentDraft, items: nextItems };
    if (ctx.mode === 'production' && ctx.conversationId) {
      await saveOrderDraft(ctx.db, ctx.tenantId, ctx.conversationId, nextDraft);
    }
    const subtotalCents = nextItems.reduce((sum, i) => sum + i.total_cents, 0);
    return {
      payload: {
        ok: true,
        items: nextItems,
        subtotal_cents: subtotalCents,
        subtotal_formatted: formatBrlCents(subtotalCents),
      },
    };
  }

  if (toolName === 'definir_endereco_pedido') {
    return handleOrderAddressTool(args, ctx, currentDraft, zones);
  }

  if (toolName === 'registrar_comprovante_pagamento') {
    return handleOrderReceiptTool(args, ctx, attendance);
  }

  if (toolName === 'calcular_total_pedido' || toolName === 'fechar_pedido') {
    let items = currentDraft.items;
    if (Array.isArray(args.items) && args.items.length > 0) {
      const validated = buildValidatedOrderItems(args.items, catalog, allGroups);
      if (!validated.ok) return { isError: true, payload: validated };
      items = validated.items;
    }
    if (!items.length) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'empty_order',
          message: 'Ainda não há itens no pedido. Monte os itens primeiro com montar_pedido.',
        },
      };
    }

    const fulfillment: OrderFulfillmentType =
      args.fulfillment_type === 'pickup' || args.fulfillment_type === 'delivery'
        ? args.fulfillment_type
        : currentDraft.fulfillment_type;

    if (fulfillment === 'delivery' && !attendance.accepts_delivery) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'delivery_disabled',
          message: 'Este negócio trabalha apenas com retirada no local.',
        },
      };
    }
    if (fulfillment === 'pickup' && !attendance.accepts_pickup) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'pickup_disabled',
          message: 'Este negócio trabalha apenas com entrega.',
        },
      };
    }

    const zoneInput = cleanOrderStr(args.delivery_zone, 120) || currentDraft.delivery_zone_id;
    const zone = fulfillment === 'delivery' ? matchDeliveryZone(zones, zoneInput) : undefined;
    if (fulfillment === 'delivery' && zones.length > 0 && !zone) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'delivery_zone_required',
          available_zones: zones.map((z) => ({
            name: z.name,
            fee_formatted: z.fee_cents > 0 ? formatBrlCents(z.fee_cents) : 'Grátis',
          })),
          message: 'Informe o bairro de entrega para calcular a taxa corretamente.',
        },
      };
    }

    const rawMethod = cleanOrderStr(args.payment_method, 40) || currentDraft.payment_method || '';
    const paymentMethod: OrderPaymentMethod | null =
      rawMethod === 'pix' ||
      rawMethod === 'cash' ||
      rawMethod === 'card_on_delivery' ||
      rawMethod === 'link'
        ? rawMethod
        : null;

    const changeForCents =
      typeof args.change_for_cents === 'number' &&
      Number.isFinite(args.change_for_cents) &&
      args.change_for_cents > 0
        ? Math.round(args.change_for_cents)
        : currentDraft.change_for_cents;

    const scheduledFor =
      cleanOrderStr(args.scheduled_for, 64) || currentDraft.scheduled_for || null;
    const subtotalCents = items.reduce((sum, i) => sum + i.total_cents, 0);
    const deliveryFeeCents = fulfillment === 'delivery' ? (zone?.fee_cents ?? 0) : 0;
    const totalCents = subtotalCents + deliveryFeeCents;
    const depositCents =
      attendance.pre_order_enabled && attendance.pre_order_deposit_percent > 0
        ? Math.round((totalCents * attendance.pre_order_deposit_percent) / 100)
        : null;
    const belowMinimum =
      attendance.min_order_cents > 0 && subtotalCents < attendance.min_order_cents;

    if (toolName === 'calcular_total_pedido') {
      const nextDraft: OrderDraftRecord = {
        ...currentDraft,
        items,
        fulfillment_type: fulfillment,
        delivery_zone_id: zone?.id ?? currentDraft.delivery_zone_id,
        scheduled_for: scheduledFor,
        payment_method: paymentMethod,
        change_for_cents: changeForCents,
      };
      if (ctx.mode === 'production' && ctx.conversationId) {
        await saveOrderDraft(ctx.db, ctx.tenantId, ctx.conversationId, nextDraft);
      }
      const summary = formatOrderCartSummary(
        items,
        fulfillment,
        zone,
        paymentMethod,
        changeForCents,
        depositCents,
      );
      return {
        payload: {
          ok: true,
          ...summary,
          deposit_cents: depositCents,
          below_minimum: belowMinimum,
          min_order_cents: attendance.min_order_cents,
          estimated_minutes: zone?.estimated_minutes ?? attendance.prep_time_minutes,
          message: belowMinimum
            ? `O pedido mínimo é ${formatBrlCents(attendance.min_order_cents)}. Falta ${formatBrlCents(attendance.min_order_cents - subtotalCents)}.`
            : 'Mostre este resumo ao cliente e peça confirmação antes de chamar fechar_pedido.',
        },
      };
    }

    if (belowMinimum) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'below_minimum_order',
          message: `O pedido mínimo é ${formatBrlCents(attendance.min_order_cents)}.`,
        },
      };
    }

    const addressText =
      cleanOrderStr(args.delivery_address_text, 400) || currentDraft.delivery_address_text || null;
    if (fulfillment === 'delivery' && !addressText) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'address_required',
          message: 'Peça e confirme o endereço de entrega antes de fechar o pedido.',
        },
      };
    }

    if (!paymentMethod) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'payment_method_required',
          message:
            'Pergunte a forma de pagamento (Pix, dinheiro ou cartão na entrega) antes de fechar.',
        },
      };
    }

    if (
      (paymentMethod === 'cash' || paymentMethod === 'card_on_delivery') &&
      !attendance.accepts_pay_on_delivery
    ) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'pay_on_delivery_disabled',
          message:
            'Pagamento na entrega não está disponível. Ofereça pagamento antecipado por Pix.',
        },
      };
    }

    if (paymentMethod === 'cash' && changeForCents && changeForCents < totalCents) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'invalid_change',
          message: `O troco informado (${formatBrlCents(changeForCents)}) é menor que o total (${formatBrlCents(totalCents)}).`,
        },
      };
    }

    if (attendance.pre_order_enabled && !scheduledFor) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'scheduled_for_required',
          message: 'Pergunte a data e horário desejados para a entrega/retirada da encomenda.',
        },
      };
    }

    if (ctx.mode === 'production' && attendance.max_concurrent_orders) {
      const activeCount = await countActiveOrders(ctx.db, ctx.tenantId);
      if (activeCount >= attendance.max_concurrent_orders) {
        return {
          isError: true,
          payload: {
            ok: false,
            error: 'kitchen_busy',
            message:
              'A cozinha atingiu o limite de pedidos simultâneos no momento. Avise o cliente sobre o prazo maior ou peça para aguardar.',
          },
        };
      }
    }

    // Pix com o Mercado Pago ligado: o Pix direto exige o e-mail que o próprio cliente passou.
    // Sem ele a IA pede antes de registrar; quem não quer passar fica com a chave do negócio.
    let payerEmail: string | null = null;
    let payerName: string | null = cleanOrderStr(args.customer_name, 120) || null;
    if (paymentMethod === 'pix' && ctx.onlinePayment && args.email_declined !== true) {
      const typed = normalizeContactEmail(args.customer_email);
      if (cleanOrderStr(args.customer_email, 300) && !typed) {
        return {
          isError: true,
          payload: {
            ok: false,
            error: 'email_invalid',
            message:
              'Esse e-mail não parece certo. Peça para o cliente conferir e mandar de novo, depois chame fechar_pedido com customer_email.',
          },
        };
      }
      const contact =
        ctx.mode === 'production' && ctx.contactId
          ? await getContactById(ctx.db, ctx.tenantId, ctx.contactId)
          : null;
      payerEmail = typed ?? contact?.email ?? null;
      payerName ??= contact?.name?.trim() || null;
      if (!payerEmail) {
        return {
          isError: true,
          payload: {
            ok: false,
            error: 'email_required',
            message:
              'Peça o e-mail do cliente para gerar o Pix, numa frase curta e sem explicar o motivo técnico. Quando ele mandar, chame fechar_pedido de novo com customer_email. Se ele não quiser passar, chame com email_declined: true.',
          },
        };
      }
      if (typed && ctx.mode === 'production' && ctx.contactId)
        await updateContactEmailStatement(ctx.db, ctx.tenantId, ctx.contactId, typed).run();
    }

    const paymentStatus: OrderPaymentStatus =
      paymentMethod === 'cash' || paymentMethod === 'card_on_delivery' ? 'on_delivery' : 'pending';
    // Com pagamento online, o Pix vira Pix direto e o link vira link do serviço; o pedido espera
    // o pagamento. Pix sem e-mail (cliente não quis passar) segue com a chave do negócio.
    const online =
      paymentStatus === 'pending' && (paymentMethod === 'link' || payerEmail)
        ? ctx.onlinePayment
        : undefined;
    const chargeCents = depositCents && depositCents > 0 ? depositCents : totalCents;
    const summary = formatOrderCartSummary(
      items,
      fulfillment,
      zone,
      paymentMethod,
      changeForCents,
      depositCents,
    );
    const estimatedMinutes = zone?.estimated_minutes ?? attendance.prep_time_minutes;

    if (ctx.mode === 'simulation') {
      const simPix =
        online && payerEmail && chargeCents > 0
          ? await online.requestPix({
              subjectType: 'order',
              subjectId: 'sim-order-1',
              subjectName: 'Pedido #101',
              amountCents: chargeCents,
              contactId: null,
              conversationId: null,
              payerEmail,
              payerName,
            })
          : null;
      if (simPix) {
        return {
          separateMessage: simPix.code,
          payload: {
            ok: true,
            simulated: true,
            order_id: 'sim-order-1',
            order_number: 101,
            ...summary,
            deposit_cents: depositCents,
            estimated_minutes: estimatedMinutes,
            ...onlinePixPayload(simPix),
            message:
              'Pedido #101 simulado. O pedido vai para a cozinha assim que o Pix entrar; se vencer, o pedido é cancelado.',
          },
        };
      }
      const link =
        online && !payerEmail && chargeCents > 0
          ? await online.requestLink({
              subjectType: 'order',
              subjectId: 'sim-order-1',
              subjectName: 'Pedido #101',
              amountCents: chargeCents,
              contactId: null,
              conversationId: null,
            })
          : null;
      return {
        payload: {
          ok: true,
          simulated: true,
          order_id: 'sim-order-1',
          order_number: 101,
          ...summary,
          deposit_cents: depositCents,
          estimated_minutes: estimatedMinutes,
          ...(link
            ? onlinePaymentPayload(link)
            : {
                pix_key: paymentMethod === 'pix' ? attendance.pix_key || null : null,
              }),
          message: link
            ? `Pedido #101 simulado. Mande o link de pagamento; o pedido vai para a cozinha quando o pagamento entrar.`
            : `Pedido #101 simulado com sucesso! Total: ${formatBrlCents(totalCents)}. Tempo estimado: ${estimatedMinutes} min.`,
        },
      };
    }

    const created = await insertOrderWithCharge(ctx.db, {
      tenantId: ctx.tenantId,
      contactId: ctx.contactId ?? null,
      conversationId: ctx.conversationId ?? null,
      channel: ctx.channel === 'instagram' ? 'instagram' : 'whatsapp',
      customerName: cleanOrderStr(args.customer_name, 120) || null,
      customerPhone: cleanOrderStr(args.customer_phone, 40) || null,
      fulfillmentType: fulfillment,
      deliveryZoneId: zone?.id ?? null,
      deliveryZoneName: zone?.name ?? null,
      deliveryAddressId: currentDraft.delivery_address_id,
      deliveryAddressText: addressText,
      scheduledFor,
      subtotalCents,
      deliveryFeeCents,
      totalCents,
      paymentMethod,
      paymentStatus,
      status: online && chargeCents > 0 ? 'awaiting_payment' : 'new',
      changeForCents: paymentMethod === 'cash' ? changeForCents : null,
      depositCents,
      notes: cleanOrderStr(args.notes, 500) || currentDraft.notes || null,
      items: items.map((item) => ({
        catalogItemId: item.catalog_item_id,
        name: item.name,
        quantity: item.quantity,
        unitPriceCents: item.unit_price_cents,
        totalCents: item.total_cents,
        options: item.options,
        notes: item.notes,
      })),
    });

    if (created.status === 'awaiting_payment' && online && payerEmail) {
      const pix = await online.requestPix({
        subjectType: 'order',
        subjectId: created.id,
        subjectName: `Pedido #${created.order_number}`,
        amountCents: chargeCents,
        contactId: ctx.contactId ?? null,
        conversationId: ctx.conversationId ?? null,
        payerEmail,
        payerName,
      });
      if (pix) {
        return {
          separateMessage: pix.code,
          payload: {
            ok: true,
            order_id: created.id,
            order_number: created.order_number,
            ...summary,
            deposit_cents: depositCents,
            estimated_minutes: estimatedMinutes,
            ...onlinePixPayload(pix),
            message: `Pedido #${created.order_number} registrado. O pedido vai para a cozinha assim que o Pix entrar; se vencer, o pedido é cancelado.`,
          },
        };
      }
      await releaseAwaitingOrder(ctx.db, ctx.tenantId, created.id);
    } else if (created.status === 'awaiting_payment' && online) {
      const link = await online.requestLink({
        subjectType: 'order',
        subjectId: created.id,
        subjectName: `Pedido #${created.order_number}`,
        amountCents: chargeCents,
        contactId: ctx.contactId ?? null,
        conversationId: ctx.conversationId ?? null,
      });
      if (link) {
        return {
          payload: {
            ok: true,
            order_id: created.id,
            order_number: created.order_number,
            ...summary,
            deposit_cents: depositCents,
            estimated_minutes: estimatedMinutes,
            ...onlinePaymentPayload(link),
            message: `Pedido #${created.order_number} registrado. Mande o link de pagamento (vale ${link.validFor}). O pedido vai para a cozinha assim que o pagamento entrar; se o link vencer, o pedido é cancelado.`,
          },
        };
      }
      await releaseAwaitingOrder(ctx.db, ctx.tenantId, created.id);
    }

    return {
      payload: {
        ok: true,
        order_id: created.id,
        order_number: created.order_number,
        ...summary,
        deposit_cents: depositCents,
        estimated_minutes: estimatedMinutes,
        pix_key: paymentMethod === 'pix' ? attendance.pix_key || null : null,
        pix_recipient_name: paymentMethod === 'pix' ? attendance.pix_recipient_name || null : null,
        message:
          paymentMethod === 'pix' && !attendance.pix_key
            ? `Pedido #${created.order_number} registrado, mas não consegui gerar o Pix agora. Ofereça pagar em dinheiro ou cartão na entrega.`
            : paymentMethod === 'pix'
              ? `Pedido #${created.order_number} registrado! Envie a chave Pix (${attendance.pix_key}) e peça o comprovante. Nunca diga que o pagamento está confirmado antes do responsável conferir.`
              : `Pedido #${created.order_number} registrado! Tempo estimado: ${estimatedMinutes} min.`,
      },
    };
  }

  return null;
}
