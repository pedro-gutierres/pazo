import { getContactById, normalizeContactEmail, updateContactEmailStatement } from '../../contacts';
import type { OrderPaymentMethod } from '../../shared/orders-contract';
import type { VerticalToolContext, VerticalToolOutcome } from '../../shared/vertical-contract';
import { lastReplyAskedEmail } from './orders-repo';
import { cleanOrderStr } from './orders-tool-schemas';

const ASK_EMAIL =
  'Peça o e-mail do cliente para gerar o Pix, numa frase curta, sem explicar o motivo técnico e sem oferecer a opção de não passar.';

/** No resumo, o Pix direto sem e-mail conhecido já pede o e-mail junto da confirmação. */
export async function pixEmailRequest(
  ctx: VerticalToolContext,
  paymentMethod: OrderPaymentMethod | null,
): Promise<string | null> {
  if (paymentMethod !== 'pix' || !ctx.onlinePayment) return null;
  const contact =
    ctx.mode === 'production' && ctx.contactId
      ? await getContactById(ctx.db, ctx.tenantId, ctx.contactId)
      : null;
  return contact?.email ? null : `${ASK_EMAIL} Peça junto do resumo, na mesma mensagem.`;
}

export type PixPayer =
  | { payerEmail: string | null; payerName: string | null }
  | { outcome: VerticalToolOutcome };

/**
 * Quem paga o Pix direto: o e-mail que o cliente passou (ou o salvo no contato) e o nome dele.
 * Sem e-mail a IA pede antes de registrar; quem não quer passar fica com a chave do negócio.
 */
export async function resolvePixPayer(
  args: Record<string, unknown>,
  ctx: VerticalToolContext,
  paymentMethod: OrderPaymentMethod | null,
): Promise<PixPayer> {
  // Pix com o Mercado Pago ligado: o Pix direto exige o e-mail que o próprio cliente passou.
  // Sem ele a IA pede antes de registrar; quem não quer passar fica com a chave do negócio.
  let payerEmail: string | null = null;
  let payerName: string | null = cleanOrderStr(args.customer_name, 120) || null;
  // A recusa só vale depois de a IA ter pedido o e-mail na resposta anterior.
  const declined =
    args.email_declined === true &&
    (ctx.mode !== 'production' ||
      !ctx.conversationId ||
      (await lastReplyAskedEmail(ctx.db, ctx.tenantId, ctx.conversationId)));
  if (paymentMethod === 'pix' && ctx.onlinePayment && !declined) {
    const typed = normalizeContactEmail(args.customer_email);
    if (cleanOrderStr(args.customer_email, 300) && !typed) {
      return {
        outcome: {
          isError: true,
          payload: {
            ok: false,
            error: 'email_invalid',
            message:
              'Esse e-mail não parece certo. Peça para o cliente conferir e mandar de novo, depois chame fechar_pedido com customer_email.',
          },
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
        outcome: {
          isError: true,
          payload: {
            ok: false,
            error: 'email_required',
            message: `${ASK_EMAIL} Quando ele mandar, chame fechar_pedido de novo com customer_email. Se ele recusar por conta própria, chame com email_declined: true.`,
          },
        },
      };
    }
    if (typed && ctx.mode === 'production' && ctx.contactId)
      await updateContactEmailStatement(ctx.db, ctx.tenantId, ctx.contactId, typed).run();
  }
  return { payerEmail, payerName };
}
