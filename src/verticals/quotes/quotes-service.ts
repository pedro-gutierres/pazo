import { conversationLastInboundMs, sendBusinessNotice } from '../../channels';
import { AppError } from '../../shared/errors';
import { logError } from '../../shared/log';
import type { PaymentSubjectInfo } from '../../shared/online-payment-contract';
import {
  type QuoteActionResult,
  quoteDepositCents,
  quoteFollowUpDueMs,
  quoteFollowUpText,
  quoteMessageText,
  quoteValidUntil,
  type QuoteActionInput,
  type QuotesAttendanceConfig,
  type QuotesAttendanceInput,
} from '../../shared/quotes-contract';
import type { PixReceipt } from '../../shared/pix-contract';
import type { Env } from '../../shared/types';
import {
  approveQuote,
  claimQuoteFollowUp,
  completeQuote,
  declineQuote,
  getQuote,
  getQuotesAttendance,
  listDueQuoteFollowUps,
  listQuotes,
  savePricedQuote,
  setQuoteAgreedDate,
  setQuoteFollowUpDue,
  setQuotePaymentStatus,
  updateQuotesPix,
  upsertQuotesAttendanceStatement,
  type StoredQuote,
} from './quotes-repo';

// Regras de Orçamentos do lado do dono: ajustes, preço respondido, aprovação, conclusão e a
// retomada única do orçamento enviado sem resposta.

export function seedQuotesAttendanceStatement(db: D1Database, tenantId: string) {
  return upsertQuotesAttendanceStatement(db, tenantId, {
    validity_days: 7,
    conditions: '',
    deposit_percent: 0,
    follow_up: true,
  });
}

export async function getQuotesAttendanceState(db: D1Database, tenantId: string) {
  const { config, configured } = await getQuotesAttendance(db, tenantId);
  return { attendance: config, configured };
}

export async function saveQuotesAttendanceConfig(
  db: D1Database,
  tenantId: string,
  input: QuotesAttendanceInput,
): Promise<QuotesAttendanceConfig> {
  if (input.deposit_percent > 0) {
    const { config } = await getQuotesAttendance(db, tenantId);
    if (!config.pix_key)
      throw new AppError(
        400,
        'PIX_REQUIRED',
        'Para pedir sinal, coloque antes a chave Pix em Configurações.',
      );
  }
  await upsertQuotesAttendanceStatement(db, tenantId, input).run();
  return (await getQuotesAttendance(db, tenantId)).config;
}

export async function saveQuotesPix(
  db: D1Database,
  tenantId: string,
  pix: PixReceipt,
): Promise<QuotesAttendanceConfig> {
  if (!(await updateQuotesPix(db, tenantId, pix)))
    throw new AppError(
      400,
      'PIX_IN_USE',
      'Você pede sinal nos orçamentos. Deixe uma chave Pix ou tire o sinal em Atendimento.',
    );
  return (await getQuotesAttendance(db, tenantId)).config;
}

export function listWorkspaceQuotes(db: D1Database, tenantId: string) {
  return listQuotes(db, tenantId);
}

async function requireQuote(db: D1Database, tenantId: string, quoteId: string) {
  const quote = await getQuote(db, tenantId, quoteId);
  if (!quote) throw new AppError(404, undefined, 'Não achei esse orçamento.');
  return quote;
}

function changed(ok: boolean) {
  if (!ok) throw new AppError(409, undefined, 'Esse orçamento mudou. Atualize a página.');
}

async function priceQuote(
  env: Env,
  tenantId: string,
  quote: StoredQuote,
  input: Extract<QuoteActionInput, { action: 'price' }>,
  now: number,
): Promise<QuoteActionResult> {
  const { config } = await getQuotesAttendance(env.DB, tenantId);
  const validUntil = quoteValidUntil(now, config.validity_days);
  changed(
    await savePricedQuote(env.DB, tenantId, quote.id, {
      options: input.options,
      note: input.note,
      validUntil,
      sentAt: new Date(now).toISOString(),
    }),
  );
  const priced = await requireQuote(env.DB, tenantId, quote.id);
  const message = quoteMessageText(priced, config);
  if (!priced.conversation_id) return { quote: priced, delivery: 'no_conversation', message };
  const result = await sendBusinessNotice(env, tenantId, priced.conversation_id, message, now);
  if (!result.sent) return { quote: priced, delivery: result.reason, message };
  if (config.follow_up) {
    const inbound = await conversationLastInboundMs(env.DB, tenantId, priced.conversation_id);
    const due = quoteFollowUpDueMs(now, inbound);
    if (due !== null) {
      await setQuoteFollowUpDue(env.DB, tenantId, priced.id, new Date(due).toISOString());
    }
  }
  return { quote: priced, delivery: 'sent' };
}

export async function applyQuoteAction(
  env: Env,
  tenantId: string,
  quoteId: string,
  input: QuoteActionInput,
  now = Date.now(),
): Promise<QuoteActionResult> {
  const quote = await requireQuote(env.DB, tenantId, quoteId);
  switch (input.action) {
    case 'price':
      if (quote.status !== 'waiting' && quote.status !== 'sent') {
        throw new AppError(409, undefined, 'Esse orçamento já foi respondido pelo cliente.');
      }
      return priceQuote(env, tenantId, quote, input, now);
    case 'approve': {
      const option =
        quote.options.find((entry) => entry.id === input.option_id) ??
        (quote.options.length === 1 ? quote.options[0] : undefined);
      if (!option) throw new AppError(400, undefined, 'Escolha a opção que o cliente aprovou.');
      const { config } = await getQuotesAttendance(env.DB, tenantId);
      changed(
        await approveQuote(env.DB, tenantId, quote.id, {
          optionId: option.id,
          approvedCents: option.price_cents,
          depositCents: quoteDepositCents(option.price_cents, config.deposit_percent),
        }),
      );
      break;
    }
    case 'done':
      changed(await completeQuote(env.DB, tenantId, quote.id));
      break;
    case 'decline':
      changed(await declineQuote(env.DB, tenantId, quote.id, input.reason || null));
      break;
    case 'agreed_date':
      changed(await setQuoteAgreedDate(env.DB, tenantId, quote.id, input.agreed_date));
      break;
  }
  return { quote: await requireQuote(env.DB, tenantId, quote.id) };
}

/**
 * A cobrança do sinal foi resolvida (pelo dono ou pelo pagamento online). Sinal vencido deixa o
 * orçamento aprovado com o sinal pendente: a IA manda outro link quando o cliente voltar.
 */
export async function settleQuoteCharge(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  outcome: 'paid' | 'pending' | 'expired',
): Promise<boolean> {
  await setQuotePaymentStatus(db, tenantId, quoteId, outcome === 'paid' ? 'paid' : 'pending');
  return true;
}

/** Orçamento aprovado com sinal ainda não pago, que pode receber um link. */
export async function quotePaymentSubject(
  db: D1Database,
  tenantId: string,
  quoteId: string,
): Promise<PaymentSubjectInfo | null> {
  const quote = await getQuote(db, tenantId, quoteId);
  if (quote?.status !== 'approved' || quote.payment_status !== 'pending') return null;
  if (!quote.deposit_cents || quote.deposit_cents <= 0) return null;
  return {
    subjectName: `Sinal · Orçamento #${quote.quote_number}`,
    amountCents: quote.deposit_cents,
    contactId: quote.contact_id,
    conversationId: quote.conversation_id,
  };
}

/**
 * Retomada única: manda um lembrete gentil no orçamento enviado e ainda sem resposta. Se o
 * cliente já respondeu, ou um atendente assumiu a conversa, a retomada é dispensada.
 */
export async function runQuoteFollowUps(env: Env, now = Date.now()) {
  const due = await listDueQuoteFollowUps(env.DB, new Date(now).toISOString());
  let sent = 0;
  let skipped = 0;
  for (const quote of due) {
    if (!(await claimQuoteFollowUp(env.DB, quote.tenant_id, quote.id))) continue;
    if (quote.answered || quote.paused) {
      skipped++;
      continue;
    }
    try {
      const result = await sendBusinessNotice(
        env,
        quote.tenant_id,
        quote.conversation_id,
        quoteFollowUpText(quote),
        now,
      );
      if (result.sent) sent++;
      else skipped++;
    } catch (error) {
      logError('QUOTE_FOLLOW_UP_FAILED', {
        tenant_id: quote.tenant_id,
        error,
        details: { quote_id: quote.id },
      });
      skipped++;
    }
  }
  return { total: due.length, sent, skipped };
}
