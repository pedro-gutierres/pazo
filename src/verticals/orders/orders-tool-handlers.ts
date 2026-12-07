import { createContactAddress, listContactAddresses } from '../../contacts';
import {
  findChargeByProofReference,
  normalizeProofReference,
  recordVerifiedProofCharge,
  verifyPaymentProof,
} from '../../payments';
import {
  formatBrlCents,
  type OrderDeliveryZone,
  type OrdersAttendanceConfig,
} from '../../shared/orders-contract';
import type { VerticalToolContext, VerticalToolOutcome } from '../../shared/vertical-contract';
import {
  getLatestOpenOrderForConversation,
  getOrderById,
  saveOrderDraft,
  updateOrderPaymentStatus,
  type OrderDraftRecord,
} from './orders-repo';
import { cleanOrderStr, matchDeliveryZone } from './orders-tool-schemas';

export async function handleOrderAddressTool(
  args: Record<string, unknown>,
  ctx: VerticalToolContext,
  currentDraft: OrderDraftRecord,
  zones: readonly OrderDeliveryZone[],
): Promise<VerticalToolOutcome> {
  const savedAddresses = ctx.contactId
    ? await listContactAddresses(ctx.db, ctx.tenantId, ctx.contactId)
    : [];
  const action = args.action === 'list' ? 'list' : 'set';
  const addressId = cleanOrderStr(args.address_id, 80);
  const street = cleanOrderStr(args.street, 180);

  if (action === 'list' || (!addressId && !street)) {
    return {
      payload: {
        ok: true,
        saved_addresses: savedAddresses.map((addr) => ({
          id: addr.id,
          street: addr.street,
          number: addr.number,
          complement: addr.complement,
          neighborhood: addr.neighborhood,
          city: addr.city,
          reference: addr.reference,
        })),
        delivery_zones: zones.map((z) => ({
          id: z.id,
          name: z.name,
          fee_formatted: z.fee_cents > 0 ? formatBrlCents(z.fee_cents) : 'Grátis',
        })),
      },
    };
  }

  let chosenId: string | null = null;
  let neighborhood = cleanOrderStr(args.neighborhood, 120);
  let addressText = '';

  if (addressId) {
    const existing = savedAddresses.find((a) => a.id === addressId);
    if (!existing) {
      return {
        isError: true,
        payload: {
          ok: false,
          error: 'address_not_found',
          message: 'Endereço salvo não encontrado. Peça o endereço completo ao cliente.',
        },
      };
    }
    chosenId = existing.id;
    neighborhood = existing.neighborhood ?? neighborhood;
    addressText = [
      existing.street,
      existing.number,
      existing.complement,
      existing.neighborhood,
      existing.city,
      existing.reference ? `Ref: ${existing.reference}` : null,
    ]
      .filter(Boolean)
      .join(', ');
  } else {
    const number = cleanOrderStr(args.number, 30) || null;
    const complement = cleanOrderStr(args.complement, 120) || null;
    const city = cleanOrderStr(args.city, 120) || null;
    const reference = cleanOrderStr(args.reference, 180) || null;
    addressText = [
      street,
      number,
      complement,
      neighborhood || null,
      city,
      reference ? `Ref: ${reference}` : null,
    ]
      .filter(Boolean)
      .join(', ');
    if (ctx.mode === 'production' && ctx.contactId) {
      chosenId = await createContactAddress(ctx.db, ctx.tenantId, ctx.contactId, {
        street,
        number,
        complement,
        neighborhood: neighborhood || null,
        city,
        reference,
        isDefault: savedAddresses.length === 0,
      });
    }
  }

  const zone = matchDeliveryZone(zones, neighborhood || addressText);
  if (zones.length > 0 && !zone) {
    return {
      isError: true,
      payload: {
        ok: false,
        error: 'outside_delivery_area',
        address_text: addressText,
        available_zones: zones.map((z) => z.name),
        message: `Não encontrei taxa cadastrada para o bairro "${neighborhood || addressText}". Pergunte o bairro exato ou ofereça retirada no local.`,
      },
    };
  }

  const nextDraft: OrderDraftRecord = {
    ...currentDraft,
    fulfillment_type: 'delivery',
    delivery_address_id: chosenId,
    delivery_address_text: addressText,
    delivery_zone_id: zone?.id ?? null,
  };
  if (ctx.mode === 'production' && ctx.conversationId) {
    await saveOrderDraft(ctx.db, ctx.tenantId, ctx.conversationId, nextDraft);
  }

  return {
    payload: {
      ok: true,
      address_id: chosenId,
      address_text: addressText,
      delivery_zone: zone
        ? {
            id: zone.id,
            name: zone.name,
            fee_cents: zone.fee_cents,
            fee_formatted: zone.fee_cents > 0 ? formatBrlCents(zone.fee_cents) : 'Grátis',
            estimated_minutes: zone.estimated_minutes,
          }
        : null,
    },
  };
}

export async function handleOrderReceiptTool(
  args: Record<string, unknown>,
  ctx: VerticalToolContext,
  attendance: OrdersAttendanceConfig,
): Promise<VerticalToolOutcome> {
  const orderIdArg = cleanOrderStr(args.order_id, 80);
  const targetOrder =
    orderIdArg && ctx.mode === 'production'
      ? await getOrderById(ctx.db, ctx.tenantId, orderIdArg)
      : ctx.mode === 'production' && ctx.conversationId
        ? await getLatestOpenOrderForConversation(ctx.db, ctx.tenantId, ctx.conversationId)
        : null;

  const extracted = {
    is_receipt: args.is_receipt === true,
    amount_cents:
      typeof args.amount_cents === 'number' && Number.isFinite(args.amount_cents)
        ? Math.round(args.amount_cents)
        : null,
    recipient_name: cleanOrderStr(args.recipient_name, 160) || null,
    paid_at: cleanOrderStr(args.paid_at, 64) || null,
    reference_code: normalizeProofReference(cleanOrderStr(args.reference_code, 120)),
    notes: cleanOrderStr(args.notes, 240) || null,
  };

  const duplicate =
    extracted.reference_code && ctx.mode === 'production'
      ? Boolean(
          await findChargeByProofReference(
            ctx.db,
            ctx.tenantId,
            extracted.reference_code,
            targetOrder?.id,
          ),
        )
      : false;

  const expectedAmount = targetOrder
    ? targetOrder.deposit_cents && targetOrder.deposit_cents > 0
      ? targetOrder.deposit_cents
      : targetOrder.total_cents
    : null;

  const verification = verifyPaymentProof(extracted, {
    amountCents: expectedAmount,
    recipientName: attendance.pix_recipient_name || null,
    duplicateReference: duplicate,
  });

  if (!verification.valid) {
    return {
      isError: true,
      payload: {
        ok: false,
        error: verification.blockedReason ?? 'invalid_receipt',
        warnings: verification.warnings,
        message:
          verification.blockedReason === 'duplicate_reference'
            ? 'Este código de comprovante já foi usado em outro pagamento. Avise o cliente com educação e peça para verificar e enviar o comprovante correto.'
            : 'Não reconheci um comprovante válido. Peça ao cliente para enviar o comprovante legível.',
      },
    };
  }

  if (ctx.mode === 'production') {
    const subjectId = targetOrder?.id ?? ctx.conversationId ?? crypto.randomUUID();
    const subjectName = targetOrder ? `Pedido #${targetOrder.order_number}` : 'Pagamento Pix';
    await recordVerifiedProofCharge(ctx.db, {
      tenantId: ctx.tenantId,
      contactId: ctx.contactId ?? targetOrder?.contact_id ?? null,
      conversationId: ctx.conversationId ?? targetOrder?.conversation_id ?? null,
      subjectType: 'order',
      subjectId,
      subjectName,
      amountCents: extracted.amount_cents ?? expectedAmount,
      method: 'pix',
      proofReference: extracted.reference_code,
      proofDataJson: JSON.stringify({
        recipient_name: extracted.recipient_name,
        paid_at: extracted.paid_at,
        extracted_amount_cents: extracted.amount_cents,
        checks: verification.checks,
        warnings: verification.warnings,
      }),
    });
    if (targetOrder) {
      await updateOrderPaymentStatus(ctx.db, ctx.tenantId, targetOrder.id, 'informed');
    }
  }

  return {
    payload: {
      ok: true,
      status: 'informed',
      order_number: targetOrder?.order_number ?? null,
      checks: verification.checks,
      warnings: verification.warnings,
      message:
        'Comprovante registrado como "pagamento informado — conferir". Agradeça e diga ao cliente que o responsável vai conferir o pagamento e avisar. NUNCA diga que o pagamento foi confirmado.',
    },
  };
}
