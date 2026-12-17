import * as v from 'valibot';
import { defineRoute, responseOf } from './api-contract';
import { formatBrlCents } from './orders-contract';
import { pixReceiptBody } from './pix-contract';

// Contratos, tipos e textos puros de Orçamentos (vertical `quotes`).
// Roda no Worker e no painel: não importe nada do backend.

export const QUOTE_STATUSES = ['waiting', 'sent', 'approved', 'done', 'declined'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_PAYMENT_STATUSES = ['none', 'pending', 'informed', 'paid'] as const;
export type QuotePaymentStatus = (typeof QUOTE_PAYMENT_STATUSES)[number];

export const QUOTE_MAX_OPTIONS = 4;
export const QUOTE_MAX_QUESTIONS = 8;
export const QUOTE_QUESTION_LIMIT = 160;

/** Retomada: uma vez, cerca de 20h depois do envio, antes de a janela de 24h do canal fechar. */
export const QUOTE_FOLLOW_UP_AFTER_MS = 20 * 60 * 60 * 1000;
const CHANNEL_WINDOW_MARGIN_MS = 23 * 60 * 60 * 1000;
const FOLLOW_UP_MIN_GAP_MS = 4 * 60 * 60 * 1000;

export interface QuotesAttendanceConfig {
  validity_days: number;
  conditions: string;
  deposit_percent: number;
  pix_key: string;
  pix_recipient_name: string;
  follow_up: boolean;
  updated_at?: string;
}

export function defaultQuotesAttendance(): QuotesAttendanceConfig {
  return {
    validity_days: 7,
    conditions: '',
    deposit_percent: 0,
    pix_key: '',
    pix_recipient_name: '',
    follow_up: true,
  };
}

export interface QuoteAnswer {
  question: string;
  answer: string;
}

export interface QuoteOption {
  id: string;
  label: string;
  price_cents: number;
}

export interface QuoteMedia {
  message_id: number;
  media_type: 'image' | 'audio';
}

export interface QuoteRecord {
  id: string;
  quote_number: number;
  status: QuoteStatus;
  channel: 'whatsapp' | 'instagram' | null;
  conversation_id: string | null;
  customer_name: string | null;
  service_name: string;
  catalog_item_id: string | null;
  answers: QuoteAnswer[];
  summary: string | null;
  note: string | null;
  options: QuoteOption[];
  valid_until: string | null;
  agreed_date: string | null;
  chosen_option_id: string | null;
  approved_cents: number | null;
  deposit_cents: number | null;
  payment_status: QuotePaymentStatus;
  decline_reason: string | null;
  media: QuoteMedia[];
  sent_at: string | null;
  follow_up_sent_at: string | null;
  created_at: string;
  updated_at: string;
  /** Comprovante esperando o dono conferir. */
  proof: { charge_id: string; amount_cents: number | null } | null;
}

/** Perguntas de coleta de cada nicho: o dono parte delas e ajusta em cada serviço. */
export const QUOTE_NICHE_QUESTIONS: Record<string, readonly string[]> = {
  tattoo: [
    'Tem uma referência ou ideia do desenho?',
    'Em que parte do corpo?',
    'Qual o tamanho aproximado, em centímetros?',
    'Colorida ou preta e cinza?',
  ],
  renovation: [
    'O que precisa ser feito?',
    'Pode mandar fotos do lugar?',
    'Quais as medidas aproximadas?',
    'Em que bairro fica?',
    'Para quando você precisa?',
  ],
  custom_furniture: [
    'Qual móvel ou ambiente?',
    'Quais as medidas do espaço?',
    'Tem uma foto ou referência do que imagina?',
    'Em que bairro fica?',
  ],
  print_shop: [
    'O que você quer imprimir?',
    'Qual a quantidade?',
    'Qual o tamanho e o material?',
    'Já tem a arte pronta?',
    'Para quando precisa?',
  ],
  service_provider: [
    'Qual serviço você precisa?',
    'Em qual bairro ou cidade fica o atendimento?',
    'Para quando você precisa?',
    'Pode mandar uma foto ou detalhe para ajudar na cotação?',
  ],
  tech_repair: [
    'Qual o aparelho e o modelo?',
    'O que está acontecendo com ele?',
    'Pode mandar uma foto ou vídeo do problema?',
  ],
  photographer: [
    'Qual o tipo de evento ou ensaio?',
    'Qual a data?',
    'Onde vai ser?',
    'Quantas horas de cobertura?',
  ],
  event_services: ['Qual o tipo de festa?', 'Qual a data?', 'Quantos convidados?', 'Onde vai ser?'],
};

export const QUOTE_GENERIC_QUESTIONS: readonly string[] = [
  'O que você precisa?',
  'Pode mandar fotos ou uma referência?',
  'Para quando precisa?',
];

export function defaultQuoteQuestions(nicheTemplate?: string | null): readonly string[] {
  return (nicheTemplate && QUOTE_NICHE_QUESTIONS[nicheTemplate]) || QUOTE_GENERIC_QUESTIONS;
}

/** Valor do sinal a partir do valor aprovado e da porcentagem do dono (arredondado ao centavo). */
export function quoteDepositCents(approvedCents: number, percent: number): number | null {
  if (!Number.isSafeInteger(approvedCents) || approvedCents <= 0) return null;
  if (!Number.isFinite(percent) || percent <= 0) return null;
  const cents = Math.round((approvedCents * Math.min(percent, 100)) / 100);
  return cents > 0 ? cents : null;
}

/**
 * Quando retomar um orçamento enviado: cerca de 20h depois do envio, mas sempre antes de a
 * janela de 24h aberta pela última mensagem do cliente fechar. Sem janela útil, não retoma.
 */
export function quoteFollowUpDueMs(sentAtMs: number, lastInboundMs: number | null): number | null {
  if (lastInboundMs === null || !Number.isFinite(lastInboundMs)) return null;
  const due = Math.min(
    sentAtMs + QUOTE_FOLLOW_UP_AFTER_MS,
    lastInboundMs + CHANNEL_WINDOW_MARGIN_MS,
  );
  return due - sentAtMs >= FOLLOW_UP_MIN_GAP_MS ? due : null;
}

/** Data `YYYY-MM-DD` (fuso de Brasília) daqui a `days` dias. */
export function quoteValidUntil(nowMs: number, days: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs + days * 24 * 60 * 60 * 1000));
}

/** `2026-12-15` → `15/12`; `2026-12-15 14:00` → `15/12 às 14:00`. */
export function formatQuoteDate(value: string | null | undefined): string {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?$/);
  if (!match) return '';
  const [, , month, day, time] = match;
  return `${day}/${month}${time ? ` às ${time}` : ''}`;
}

function firstName(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] ?? '';
}

/** Mensagem que o cliente recebe quando o dono responde o preço. */
export function quoteMessageText(
  quote: Pick<QuoteRecord, 'customer_name' | 'service_name' | 'options' | 'note' | 'valid_until'>,
  config: Pick<QuotesAttendanceConfig, 'conditions' | 'deposit_percent'>,
): string {
  const name = firstName(quote.customer_name);
  const options = quote.options;
  const single = options.length === 1 ? options[0] : undefined;
  const lines = [
    `Oi${name ? `, ${name}` : ''}! Seu orçamento de *${quote.service_name}* ficou pronto:`,
  ];
  if (single) {
    lines.push(
      single.label.trim()
        ? `${single.label.trim()}: *${formatBrlCents(single.price_cents)}*`
        : `Valor: *${formatBrlCents(single.price_cents)}*`,
    );
  } else {
    for (const option of options) {
      lines.push(`• ${option.label.trim()}: *${formatBrlCents(option.price_cents)}*`);
    }
  }
  if (quote.note?.trim()) lines.push('', quote.note.trim());
  const extra: string[] = [];
  const until = formatQuoteDate(quote.valid_until);
  if (until) extra.push(`Vale até ${until}.`);
  if (config.conditions.trim()) extra.push(config.conditions.trim());
  if (config.deposit_percent > 0) {
    extra.push(`Para reservar, o sinal é de ${config.deposit_percent}% pelo Pix.`);
  }
  if (extra.length) lines.push('', extra.join(' '));
  lines.push(
    '',
    options.length > 1
      ? 'É só me dizer qual opção prefere e eu já deixo reservado.'
      : 'É só me responder por aqui se quiser fechar.',
  );
  return lines.join('\n');
}

/** Retomada única do orçamento enviado e ainda sem resposta. */
export function quoteFollowUpText(quote: Pick<QuoteRecord, 'customer_name' | 'service_name'>) {
  const name = firstName(quote.customer_name);
  return `Oi${name ? `, ${name}` : ''}! Conseguiu ver o orçamento de *${quote.service_name}*? Se tiver alguma dúvida ou quiser ajustar alguma coisa, é só me falar.`;
}

// --- Schemas Valibot das rotas HTTP de Orçamentos ---

const trimmed = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));
const cents = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100_000_000));
const agreedDate = v.pipe(
  v.string(),
  v.trim(),
  v.regex(/^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?$/, 'Informe a data no formato certo.'),
);

export const quotesAttendanceBody = v.strictObject({
  validity_days: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(90)),
  conditions: trimmed(500),
  deposit_percent: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100)),
  follow_up: v.boolean(),
});
export type QuotesAttendanceInput = v.InferOutput<typeof quotesAttendanceBody>;

export const quoteActionBody = v.variant('action', [
  v.strictObject({
    action: v.literal('price'),
    options: v.pipe(
      v.array(v.strictObject({ label: trimmed(80), price_cents: cents })),
      v.minLength(1, 'Informe pelo menos um valor.'),
      v.maxLength(QUOTE_MAX_OPTIONS, `Mande no máximo ${QUOTE_MAX_OPTIONS} opções.`),
      v.check(
        (options) => options.length === 1 || options.every((option) => option.label.length > 0),
        'Dê um nome a cada opção.',
      ),
    ),
    note: v.optional(trimmed(500), ''),
  }),
  v.strictObject({ action: v.literal('approve'), option_id: v.optional(v.string()) }),
  v.strictObject({ action: v.literal('done') }),
  v.strictObject({ action: v.literal('decline'), reason: v.optional(trimmed(300), '') }),
  v.strictObject({ action: v.literal('agreed_date'), agreed_date: v.nullable(agreedDate) }),
]);
export type QuoteActionInput = v.InferOutput<typeof quoteActionBody>;

/** Como o orçamento chegou ao cliente, para o painel dizer o que fazer quando não chegou. */
export type QuoteDelivery =
  | 'sent'
  | 'window_closed'
  | 'not_connected'
  | 'failed'
  | 'no_conversation';

export interface QuoteActionResult {
  quote: QuoteRecord;
  delivery?: QuoteDelivery;
  /** Texto do orçamento, para o dono mandar do celular quando não deu para enviar daqui. */
  message?: string;
}

export const quoteRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/quotes',
    response: responseOf<{ quotes: QuoteRecord[]; total: number }>(),
  }),
  attendance: defineRoute({
    method: 'GET',
    path: '/api/quotes/attendance',
    response: responseOf<{ attendance: QuotesAttendanceConfig; configured: boolean }>(),
  }),
  saveAttendance: defineRoute({
    method: 'PUT',
    path: '/api/quotes/attendance',
    body: quotesAttendanceBody,
    response: responseOf<{ attendance: QuotesAttendanceConfig }>(),
  }),
  savePix: defineRoute({
    method: 'PATCH',
    path: '/api/quotes/attendance/pix',
    body: pixReceiptBody,
    response: responseOf<{ attendance: QuotesAttendanceConfig }>(),
  }),
  act: defineRoute({
    method: 'PATCH',
    path: '/api/quotes/:id',
    body: quoteActionBody,
    response: responseOf<QuoteActionResult>(),
  }),
};
