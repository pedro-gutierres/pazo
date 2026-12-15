import { parseRequiredChannel } from '../../channels';
import {
  findChargeByProofReference,
  normalizeProofReference,
  recordVerifiedProofCharge,
  verifyPaymentProof,
} from '../../payments';
import { onlinePaymentPayload } from '../../shared/online-payment-contract';
import { formatBrlCents } from '../../shared/orders-contract';
import {
  defaultQuoteQuestions,
  formatQuoteDate,
  quoteDepositCents,
  type QuoteAnswer,
  type QuotesAttendanceConfig,
} from '../../shared/quotes-contract';
import type { CatalogItem } from '../../shared/types';
import type {
  VerticalAiToolSpec,
  VerticalToolContext,
  VerticalToolOutcome,
} from '../../shared/vertical-contract';
import {
  appendQuoteSummary,
  approveQuote,
  attachRecentConversationMedia,
  declineQuote,
  getQuotesAttendance,
  insertQuote,
  listConversationQuotes,
  setQuotePaymentStatus,
  updateWaitingQuote,
  type StoredQuote,
} from './quotes-repo';

export const QUOTES_AI_TOOLS: readonly VerticalAiToolSpec[] = [
  {
    name: 'ver_servicos_orcamento',
    description:
      'Consulta os serviços que o negócio orça, as perguntas de coleta de cada um, as condições (validade, sinal) e os orçamentos em andamento nesta conversa.',
    schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Termo de busca opcional (ex.: tatuagem, pintura).' },
      },
    },
  },
  {
    name: 'registrar_pedido_orcamento',
    description:
      'Registra o pedido de orçamento com as respostas do cliente às perguntas de coleta. As fotos e os áudios que o cliente mandou entram junto. Chame quando já tiver as respostas principais.',
    schema: {
      type: 'object',
      properties: {
        service_id: {
          type: 'string',
          description: 'ID do serviço devolvido por ver_servicos_orcamento.',
        },
        service_name: { type: 'string', description: 'Nome do serviço, se não houver ID.' },
        customer_name: { type: 'string', description: 'Nome do cliente, se ele disse.' },
        answers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              question: { type: 'string' },
              answer: { type: 'string' },
            },
            required: ['question', 'answer'],
          },
        },
        summary: { type: 'string', description: 'Resumo curto do caso para o dono.' },
      },
      required: ['answers', 'summary'],
    },
  },
  {
    name: 'anexar_ao_orcamento',
    description:
      'Junta ao orçamento em andamento as fotos e os áudios novos do cliente e um detalhe que ele acrescentou.',
    schema: {
      type: 'object',
      properties: {
        quote_id: {
          type: 'string',
          description: 'ID do orçamento (opcional; usa o mais recente).',
        },
        detail: { type: 'string', description: 'Detalhe novo dito pelo cliente (opcional).' },
      },
    },
  },
  {
    name: 'responder_orcamento',
    description:
      'Registra a resposta do cliente a um orçamento já enviado: aceite (com a opção escolhida, se houver mais de uma) ou recusa.',
    schema: {
      type: 'object',
      properties: {
        quote_id: {
          type: 'string',
          description: 'ID do orçamento (opcional; usa o mais recente).',
        },
        decision: { type: 'string', enum: ['accept', 'decline'] },
        option_id: { type: 'string', description: 'Opção escolhida, quando houver mais de uma.' },
        reason: { type: 'string', description: 'Motivo da recusa, se o cliente disse.' },
      },
      required: ['decision'],
    },
  },
  {
    name: 'registrar_comprovante_pagamento',
    description:
      'Registra o comprovante do sinal enviado pelo cliente (valor, recebedor, data e código), conferindo com o orçamento aprovado. Marca como informado; NUNCA diga que foi confirmado.',
    schema: {
      type: 'object',
      properties: {
        quote_id: {
          type: 'string',
          description: 'ID do orçamento (opcional; usa o aprovado mais recente).',
        },
        is_receipt: {
          type: 'boolean',
          description: 'true se a imagem/mensagem for comprovante de pagamento.',
        },
        amount_cents: { type: 'number', description: 'Valor lido no comprovante em centavos.' },
        recipient_name: { type: 'string', description: 'Nome do recebedor no comprovante.' },
        paid_at: { type: 'string', description: 'Data/hora do pagamento no comprovante.' },
        reference_code: { type: 'string', description: 'Código E2E ou autenticação da transação.' },
        notes: { type: 'string' },
      },
      required: ['is_receipt'],
    },
  },
];

function clean(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function norm(value: unknown): string {
  return clean(value, 200)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function quoteServices(catalog: readonly CatalogItem[]) {
  return catalog.filter(
    (item): item is CatalogItem & { id: string } =>
      Boolean(item.id) && item.vertical === 'quotes' && item.checked !== false,
  );
}

function priceLabel(item: CatalogItem): string {
  return item.price_type === 'from' && typeof item.price_cents === 'number' && item.price_cents > 0
    ? `A partir de ${formatBrlCents(item.price_cents)}`
    : 'Sob orçamento';
}

function quoteView(quote: StoredQuote) {
  return {
    id: quote.id,
    number: quote.quote_number,
    status: quote.status,
    service: quote.service_name,
    options: quote.options.map((option) => ({
      id: option.id,
      label: option.label || 'Valor',
      price: formatBrlCents(option.price_cents),
    })),
    valid_until: formatQuoteDate(quote.valid_until) || null,
    agreed_date: formatQuoteDate(quote.agreed_date) || null,
    deposit: quote.deposit_cents ? formatBrlCents(quote.deposit_cents) : null,
    payment_status: quote.payment_status,
  };
}

function parseAnswers(raw: unknown): QuoteAnswer[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const record = (entry ?? {}) as Record<string, unknown>;
      return { question: clean(record.question, 200), answer: clean(record.answer, 600) };
    })
    .filter((entry) => entry.question && entry.answer)
    .slice(0, 12);
}

function pickQuote(
  quotes: readonly StoredQuote[],
  id: string,
  statuses: readonly StoredQuote['status'][],
) {
  return id
    ? quotes.find((quote) => quote.id === id && statuses.includes(quote.status))
    : quotes.find((quote) => statuses.includes(quote.status));
}

function error(code: string, message: string): VerticalToolOutcome {
  return { isError: true, payload: { ok: false, error: code, message } };
}

function pixLine(config: QuotesAttendanceConfig, deposit: number | null) {
  if (!deposit) return null;
  return {
    deposit: formatBrlCents(deposit),
    pix_key: config.pix_key || null,
    pix_recipient_name: config.pix_recipient_name || null,
  };
}

export async function executeQuotesTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: VerticalToolContext,
): Promise<VerticalToolOutcome | null> {
  if (!QUOTES_AI_TOOLS.some((tool) => tool.name === toolName)) return null;
  const production = ctx.mode === 'production' && Boolean(ctx.conversationId);
  const services = quoteServices(ctx.catalog ?? []);
  const { config } = await getQuotesAttendance(ctx.db, ctx.tenantId);
  const open = production
    ? await listConversationQuotes(ctx.db, ctx.tenantId, ctx.conversationId!)
    : [];

  if (toolName === 'ver_servicos_orcamento') {
    const query = norm(args.query);
    return {
      payload: {
        ok: true,
        services: services
          .filter(
            (item) => !query || norm(item.name).includes(query) || norm(item.note).includes(query),
          )
          .map((item) => ({
            id: item.id,
            name: item.name,
            category: item.category ?? null,
            description: item.note ?? null,
            price: priceLabel(item),
            questions: item.questions?.length ? item.questions : defaultQuoteQuestions(null),
          })),
        rules: {
          validity_days: config.validity_days,
          conditions: config.conditions || null,
          deposit_percent: config.deposit_percent,
        },
        open_quotes: open.map(quoteView),
      },
    };
  }

  if (toolName === 'registrar_pedido_orcamento') {
    const answers = parseAnswers(args.answers);
    const summary = clean(args.summary, 1000);
    if (!answers.length && !summary) {
      return error('empty_quote', 'Colete as respostas do cliente antes de registrar o pedido.');
    }
    const id = clean(args.service_id, 80);
    const name = norm(args.service_name);
    const service =
      services.find((item) => item.id === id) ??
      (name ? services.find((item) => norm(item.name) === name) : undefined);
    const serviceName = service?.name ?? (clean(args.service_name, 120) || 'Orçamento');
    const customerName = clean(args.customer_name, 120) || null;
    if (!production) {
      return {
        payload: {
          ok: true,
          simulation: true,
          message:
            'Simulação: o pedido de orçamento não entra na lista. Diga ao cliente que o responsável vai mandar o valor por aqui. NUNCA informe preço.',
        },
      };
    }
    const waiting = open.find(
      (quote) =>
        quote.status === 'waiting' && (quote.catalog_item_id ?? null) === (service?.id ?? null),
    );
    const input = {
      catalogItemId: service?.id ?? null,
      serviceName,
      answers,
      summary: summary || null,
      customerName,
    };
    let quoteId = waiting?.id;
    if (!quoteId || !(await updateWaitingQuote(ctx.db, ctx.tenantId, quoteId, input))) {
      quoteId = await insertQuote(ctx.db, {
        ...input,
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId!,
        contactId: ctx.contactId ?? null,
        channel: parseRequiredChannel(ctx.channel),
      });
    }
    const media = await attachRecentConversationMedia(
      ctx.db,
      ctx.tenantId,
      quoteId,
      ctx.conversationId!,
    );
    return {
      payload: {
        ok: true,
        quote_id: quoteId,
        attached_media: media,
        message:
          'Pedido de orçamento registrado. Diga ao cliente que o responsável vai mandar o valor por aqui. NUNCA informe preço.',
      },
    };
  }

  if (toolName === 'anexar_ao_orcamento') {
    if (!production) return { payload: { ok: true, simulation: true } };
    const quote = pickQuote(open, clean(args.quote_id, 80), ['waiting', 'sent']);
    if (!quote) return error('no_open_quote', 'Não há orçamento em andamento nesta conversa.');
    const detail = clean(args.detail, 600);
    if (detail) await appendQuoteSummary(ctx.db, ctx.tenantId, quote.id, detail);
    const media = await attachRecentConversationMedia(
      ctx.db,
      ctx.tenantId,
      quote.id,
      ctx.conversationId!,
    );
    return { payload: { ok: true, quote_id: quote.id, attached_media: media } };
  }

  if (toolName === 'responder_orcamento') {
    if (!production) {
      return {
        payload: {
          ok: true,
          simulation: true,
          message: 'Simulação: nenhum orçamento real foi alterado.',
        },
      };
    }
    const quote = pickQuote(open, clean(args.quote_id, 80), ['sent']);
    if (!quote) {
      return error(
        'no_sent_quote',
        'Não há orçamento enviado esperando resposta. Se o valor ainda não chegou, diga que o responsável vai mandar.',
      );
    }
    if (args.decision === 'decline') {
      await declineQuote(ctx.db, ctx.tenantId, quote.id, clean(args.reason, 300) || null);
      return {
        payload: {
          ok: true,
          status: 'declined',
          message: 'Recusa registrada. Agradeça com gentileza e deixe a porta aberta.',
        },
      };
    }
    const optionId = clean(args.option_id, 80);
    const option =
      quote.options.find((entry) => entry.id === optionId) ??
      (quote.options.length === 1 ? quote.options[0] : undefined);
    if (!option) {
      return error(
        'choose_option',
        'Pergunte ao cliente qual das opções do orçamento ele quer antes de registrar o aceite.',
      );
    }
    const deposit = quoteDepositCents(option.price_cents, config.deposit_percent);
    const approved = await approveQuote(ctx.db, ctx.tenantId, quote.id, {
      optionId: option.id,
      approvedCents: option.price_cents,
      depositCents: deposit,
    });
    if (!approved) return error('quote_changed', 'Esse orçamento mudou. Confira com o cliente.');
    const link =
      deposit && ctx.onlinePayment
        ? await ctx.onlinePayment.requestLink({
            subjectType: 'quote',
            subjectId: quote.id,
            subjectName: `Sinal · Orçamento #${quote.quote_number}`,
            amountCents: deposit,
            contactId: ctx.contactId ?? null,
            conversationId: ctx.conversationId ?? null,
          })
        : null;
    if (link && deposit) {
      return {
        payload: {
          ok: true,
          status: 'approved',
          approved: formatBrlCents(option.price_cents),
          deposit: formatBrlCents(deposit),
          ...onlinePaymentPayload(link),
          message: `Aceite registrado. Mande o link do sinal (vale ${link.validFor}). A data é combinada com o responsável.`,
        },
      };
    }
    return {
      payload: {
        ok: true,
        status: 'approved',
        approved: formatBrlCents(option.price_cents),
        payment: pixLine(config, deposit),
        message: deposit
          ? 'Aceite registrado. Passe o valor do sinal e a chave Pix e peça o comprovante. A data é combinada com o responsável.'
          : 'Aceite registrado. Diga que o responsável vai combinar a data com o cliente.',
      },
    };
  }

  // registrar_comprovante_pagamento
  const quote = production ? pickQuote(open, clean(args.quote_id, 80), ['approved']) : undefined;
  const extracted = {
    is_receipt: args.is_receipt === true,
    amount_cents:
      typeof args.amount_cents === 'number' && Number.isFinite(args.amount_cents)
        ? Math.round(args.amount_cents)
        : null,
    recipient_name: clean(args.recipient_name, 160) || null,
    paid_at: clean(args.paid_at, 64) || null,
    reference_code: normalizeProofReference(clean(args.reference_code, 120)),
    notes: clean(args.notes, 240) || null,
  };
  const duplicate =
    extracted.reference_code && production
      ? Boolean(
          await findChargeByProofReference(
            ctx.db,
            ctx.tenantId,
            extracted.reference_code,
            quote?.id,
          ),
        )
      : false;
  const verification = verifyPaymentProof(extracted, {
    amountCents: quote?.deposit_cents ?? quote?.approved_cents ?? null,
    recipientName: config.pix_recipient_name || null,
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
            ? 'Este código de comprovante já foi usado em outro pagamento. Avise o cliente com educação e peça o comprovante correto.'
            : 'Não reconheci um comprovante válido. Peça ao cliente para enviar o comprovante legível.',
      },
    };
  }
  if (production) {
    await recordVerifiedProofCharge(ctx.db, {
      tenantId: ctx.tenantId,
      contactId: ctx.contactId ?? quote?.contact_id ?? null,
      conversationId: ctx.conversationId ?? null,
      subjectType: 'quote',
      subjectId: quote?.id ?? ctx.conversationId ?? crypto.randomUUID(),
      subjectName: quote ? `Orçamento #${quote.quote_number}` : 'Pagamento Pix',
      amountCents: extracted.amount_cents ?? quote?.deposit_cents ?? null,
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
    if (quote) await setQuotePaymentStatus(ctx.db, ctx.tenantId, quote.id, 'informed');
  }
  return {
    payload: {
      ok: true,
      status: 'informed',
      checks: verification.checks,
      warnings: verification.warnings,
      message:
        'Comprovante registrado para o responsável conferir. Agradeça e diga que ele vai conferir e avisar. NUNCA diga que o pagamento foi confirmado.',
    },
  };
}
