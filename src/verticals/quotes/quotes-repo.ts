import {
  defaultQuotesAttendance,
  type QuoteAnswer,
  type QuoteMedia,
  type QuoteOption,
  type QuotePaymentStatus,
  type QuoteRecord,
  type QuotesAttendanceConfig,
  type QuotesAttendanceInput,
  type QuoteStatus,
} from '../../shared/quotes-contract';
import type { PixReceipt } from '../../shared/pix-contract';
import { splitTotal, totalColumn } from '../../shared/list-total';

// Persistência SQL/D1 de Orçamentos (`quotes`): ajustes do atendimento, perguntas de coleta por
// serviço, orçamentos, opções de preço e fotos/áudios ligados a cada orçamento.

export const quotesSelectionJsonSql = (tenantExpr: string) =>
  `(SELECT json_object(
    'vertical','quotes',
    'validity_days',qa.validity_days,
    'conditions',coalesce(qa.conditions,''),
    'deposit_percent',qa.deposit_percent,
    'pix_key',coalesce(qa.pix_key,''),
    'pix_recipient_name',coalesce(qa.pix_recipient_name,''),
    'follow_up',qa.follow_up=1,
    'allow_catalog_actions',json('false'),
    'updated_at',qa.updated_at
  ) FROM quotes_attendance qa WHERE qa.tenant_id=${tenantExpr})`;

export const quotesConfiguredSql = (tenantExpr: string) =>
  `EXISTS (SELECT 1 FROM quotes_attendance qa WHERE qa.tenant_id=${tenantExpr})`;

export const quotesCatalogReferenceSql = `SELECT 'Orçamento #' || q.quote_number AS name FROM quotes q
  WHERE q.tenant_id=?1 AND q.catalog_item_id=?2 AND q.status IN ('waiting','sent')`;

interface AttendanceRow {
  validity_days: number;
  conditions: string | null;
  deposit_percent: number;
  pix_key: string | null;
  pix_recipient_name: string | null;
  follow_up: number;
  updated_at: string;
}

export async function getQuotesAttendance(
  db: D1Database,
  tenantId: string,
): Promise<{ config: QuotesAttendanceConfig; configured: boolean }> {
  const row = await db
    .prepare('SELECT * FROM quotes_attendance WHERE tenant_id=?1')
    .bind(tenantId)
    .first<AttendanceRow>();
  if (!row) return { config: defaultQuotesAttendance(), configured: false };
  return {
    configured: true,
    config: {
      validity_days: row.validity_days,
      conditions: row.conditions ?? '',
      deposit_percent: row.deposit_percent,
      pix_key: row.pix_key ?? '',
      pix_recipient_name: row.pix_recipient_name ?? '',
      follow_up: row.follow_up === 1,
      updated_at: row.updated_at,
    },
  };
}

/** Peça de gravação: ajustes de Orçamentos, criados junto do negócio ou salvos no Atendimento. */
export function upsertQuotesAttendanceStatement(
  db: D1Database,
  tenantId: string,
  input: QuotesAttendanceInput,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO quotes_attendance (
         tenant_id,validity_days,conditions,deposit_percent,follow_up,updated_at
       ) SELECT ?1,?2,?3,?4,?5,strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE EXISTS (SELECT 1 FROM tenants WHERE id=?1)
       ON CONFLICT(tenant_id) DO UPDATE SET
         validity_days=excluded.validity_days,
         conditions=excluded.conditions,
         deposit_percent=excluded.deposit_percent,
         follow_up=excluded.follow_up,
         updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    )
    .bind(
      tenantId,
      input.validity_days,
      input.conditions.trim() || null,
      input.deposit_percent,
      input.follow_up ? 1 : 0,
    );
}

/**
 * Grava só o Pix. Sem chave, só muda se o negócio não pede sinal: a conferência é da própria
 * gravação. Devolve se gravou.
 */
export async function updateQuotesPix(
  db: D1Database,
  tenantId: string,
  pix: PixReceipt,
): Promise<boolean> {
  const write = await db
    .prepare(`INSERT INTO quotes_attendance(tenant_id,pix_key,pix_recipient_name)
      VALUES(?1,?2,?3)
      ON CONFLICT(tenant_id) DO UPDATE SET
        pix_key=excluded.pix_key,
        pix_recipient_name=excluded.pix_recipient_name,
        updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE excluded.pix_key IS NOT NULL OR quotes_attendance.deposit_percent=0`)
    .bind(tenantId, pix.pix_key || null, pix.pix_recipient_name || null)
    .run();
  return write.meta.changes > 0;
}

// --- Perguntas de coleta (detalhe do serviço no catálogo) ---------------------------------------

/** Peças de gravação das perguntas de coleta do serviço, presas à revisão do item. */
export function quoteServiceDetailStatements(
  db: D1Database,
  tenantId: string,
  itemId: string,
  questions: readonly string[],
  revision: string,
): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `INSERT INTO quote_service_details (tenant_id,item_id,questions_json)
         SELECT ?1,?2,?3 WHERE EXISTS (
           SELECT 1 FROM catalog_items WHERE tenant_id=?1 AND id=?2 AND revision=?4)
         ON CONFLICT(tenant_id,item_id) DO UPDATE SET questions_json=excluded.questions_json`,
      )
      .bind(tenantId, itemId, JSON.stringify(questions), revision),
  ];
}

// --- Orçamentos ---------------------------------------------------------------------------------

interface QuoteRow {
  id: string;
  quote_number: number;
  status: QuoteStatus;
  channel: 'whatsapp' | 'instagram' | null;
  conversation_id: string | null;
  contact_id: string | null;
  customer_name: string | null;
  catalog_item_id: string | null;
  service_name: string;
  answers_json: string;
  summary: string | null;
  note: string | null;
  valid_until: string | null;
  agreed_date: string | null;
  chosen_option_id: string | null;
  approved_cents: number | null;
  deposit_cents: number | null;
  payment_status: QuotePaymentStatus;
  decline_reason: string | null;
  sent_at: string | null;
  follow_up_sent_at: string | null;
  created_at: string;
  updated_at: string;
  options_json: string;
  media_json: string;
  proof_json: string | null;
}

const quoteColumns = `q.*,
  (SELECT json_group_array(json_object('id',o.id,'label',o.label,'price_cents',o.price_cents))
     FROM (SELECT * FROM quote_options WHERE tenant_id=q.tenant_id AND quote_id=q.id ORDER BY position) o) AS options_json,
  (SELECT json_group_array(json_object('message_id',m.message_id,'media_type',m.media_type))
     FROM (SELECT * FROM quote_media WHERE tenant_id=q.tenant_id AND quote_id=q.id ORDER BY created_at, message_id) m) AS media_json,
  (SELECT json_object('charge_id',ch.id,'amount_cents',ch.amount_cents) FROM charges ch
     WHERE ch.tenant_id=q.tenant_id AND ch.subject_type='quote' AND ch.subject_id=q.id AND ch.status='informed'
     ORDER BY ch.created_at DESC LIMIT 1) AS proof_json`;

export type StoredQuote = QuoteRecord & { contact_id: string | null };

function mapQuote(row: QuoteRow): StoredQuote {
  return {
    id: row.id,
    quote_number: row.quote_number,
    status: row.status,
    channel: row.channel,
    conversation_id: row.conversation_id,
    contact_id: row.contact_id,
    customer_name: row.customer_name,
    catalog_item_id: row.catalog_item_id,
    service_name: row.service_name,
    answers: JSON.parse(row.answers_json) as QuoteAnswer[],
    summary: row.summary,
    note: row.note,
    options: JSON.parse(row.options_json) as QuoteOption[],
    valid_until: row.valid_until,
    agreed_date: row.agreed_date,
    chosen_option_id: row.chosen_option_id,
    approved_cents: row.approved_cents,
    deposit_cents: row.deposit_cents,
    payment_status: row.payment_status,
    decline_reason: row.decline_reason,
    media: JSON.parse(row.media_json) as QuoteMedia[],
    sent_at: row.sent_at,
    follow_up_sent_at: row.follow_up_sent_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    proof: row.proof_json
      ? (JSON.parse(row.proof_json) as { charge_id: string; amount_cents: number | null })
      : null,
  };
}

/** Lista para a tela de Orçamentos: abertos sempre, fechados dos últimos 60 dias. */
export async function listQuotes(
  db: D1Database,
  tenantId: string,
): Promise<{ quotes: StoredQuote[]; total: number }> {
  const { results } = await db
    .prepare(
      `SELECT ${quoteColumns}, ${totalColumn} FROM quotes q WHERE q.tenant_id=?1
         AND (q.status IN ('waiting','sent','approved') OR q.updated_at >= datetime('now','-60 days'))
       ORDER BY q.created_at DESC LIMIT 300`,
    )
    .bind(tenantId)
    .all<QuoteRow & { total: number }>();
  const { items, total } = splitTotal(results);
  return { quotes: items.map(mapQuote), total };
}

export async function getQuote(
  db: D1Database,
  tenantId: string,
  quoteId: string,
): Promise<StoredQuote | null> {
  const row = await db
    .prepare(`SELECT ${quoteColumns} FROM quotes q WHERE q.tenant_id=?1 AND q.id=?2`)
    .bind(tenantId, quoteId)
    .first<QuoteRow>();
  return row ? mapQuote(row) : null;
}

/** Orçamentos ainda em andamento nesta conversa, do mais novo ao mais antigo. */
export async function listConversationQuotes(
  db: D1Database,
  tenantId: string,
  conversationId: string,
): Promise<StoredQuote[]> {
  const { results } = await db
    .prepare(
      `SELECT ${quoteColumns} FROM quotes q WHERE q.tenant_id=?1 AND q.conversation_id=?2
         AND q.status IN ('waiting','sent','approved')
       ORDER BY q.created_at DESC LIMIT 5`,
    )
    .bind(tenantId, conversationId)
    .all<QuoteRow>();
  return results.map(mapQuote);
}

export interface NewQuoteInput {
  tenantId: string;
  conversationId: string | null;
  contactId: string | null;
  channel: 'whatsapp' | 'instagram' | null;
  customerName: string | null;
  catalogItemId: string | null;
  serviceName: string;
  answers: QuoteAnswer[];
  summary: string | null;
}

/** Cria o pedido de orçamento com o próximo número do negócio. */
export async function insertQuote(db: D1Database, input: NewQuoteInput): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO quotes (id,tenant_id,quote_number,contact_id,conversation_id,channel,customer_name,
         catalog_item_id,service_name,answers_json,summary)
       VALUES (?1,?2,(SELECT coalesce(max(quote_number),0)+1 FROM quotes WHERE tenant_id=?2),
         ?3,?4,?5,?6,?7,?8,?9,?10)`,
    )
    .bind(
      id,
      input.tenantId,
      input.contactId,
      input.conversationId,
      input.channel,
      input.customerName,
      input.catalogItemId,
      input.serviceName,
      JSON.stringify(input.answers),
      input.summary,
    )
    .run();
  return id;
}

/** Atualiza o caso enquanto o orçamento espera o preço (o cliente lembrou de mais um detalhe). */
export async function updateWaitingQuote(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  input: Pick<
    NewQuoteInput,
    'catalogItemId' | 'serviceName' | 'answers' | 'summary' | 'customerName'
  >,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE quotes SET catalog_item_id=?3, service_name=?4, answers_json=?5, summary=?6,
         customer_name=coalesce(?7,customer_name), updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND status='waiting'`,
    )
    .bind(
      tenantId,
      quoteId,
      input.catalogItemId,
      input.serviceName,
      JSON.stringify(input.answers),
      input.summary,
      input.customerName,
    )
    .run();
  return result.meta.changes === 1;
}

/**
 * Liga ao orçamento as fotos e os áudios que o cliente mandou nesta conversa nos últimos 2 dias e
 * que ainda não estão em nenhum orçamento. Devolve quantos entraram.
 */
export async function attachRecentConversationMedia(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  conversationId: string,
): Promise<number> {
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO quote_media (tenant_id,quote_id,message_id,media_type)
       SELECT m.tenant_id, ?2, m.id, m.media_type FROM messages m
       WHERE m.tenant_id=?1 AND m.conversation_id=?3 AND m.direction='in'
         AND m.media_key IS NOT NULL AND m.media_type IN ('image','audio')
         AND m.created_at >= datetime('now','-2 days')
         AND NOT EXISTS (SELECT 1 FROM quote_media qm WHERE qm.tenant_id=m.tenant_id AND qm.message_id=m.id)
       ORDER BY m.id DESC LIMIT 20`,
    )
    .bind(tenantId, quoteId, conversationId)
    .run();
  return result.meta.changes ?? 0;
}

export async function appendQuoteSummary(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  extra: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE quotes SET summary=trim(coalesce(summary,'') || char(10) || ?3), updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND status IN ('waiting','sent')`,
    )
    .bind(tenantId, quoteId, extra)
    .run();
}

/**
 * Grava o preço do dono: troca as opções, guarda a observação e a validade e marca como enviado.
 * Só vale para orçamento esperando preço ou já enviado (o dono pode corrigir o valor).
 */
export async function savePricedQuote(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  input: {
    options: ReadonlyArray<{ label: string; price_cents: number }>;
    note: string;
    validUntil: string;
    /** Hora do envio, a mesma usada para comparar com a resposta do cliente. */
    sentAt: string;
  },
): Promise<boolean> {
  const update = db
    .prepare(
      `UPDATE quotes SET status='sent', note=?3, valid_until=?4, sent_at=?5,
         follow_up_due_at=NULL, follow_up_sent_at=NULL, chosen_option_id=NULL, approved_cents=NULL,
         deposit_cents=NULL, payment_status='none', updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND status IN ('waiting','sent')`,
    )
    .bind(tenantId, quoteId, input.note || null, input.validUntil, input.sentAt);
  const guard = `EXISTS (SELECT 1 FROM quotes WHERE tenant_id=?1 AND id=?2 AND status='sent')`;
  const statements = [
    update,
    db
      .prepare(`DELETE FROM quote_options WHERE tenant_id=?1 AND quote_id=?2 AND ${guard}`)
      .bind(tenantId, quoteId),
    ...input.options.map((option, position) =>
      db
        .prepare(
          `INSERT INTO quote_options (id,tenant_id,quote_id,label,price_cents,position)
           SELECT ?3,?1,?2,?4,?5,?6 WHERE ${guard}`,
        )
        .bind(tenantId, quoteId, crypto.randomUUID(), option.label, option.price_cents, position),
    ),
  ];
  const [result] = await db.batch(statements);
  return result?.meta.changes === 1;
}

export async function approveQuote(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  input: { optionId: string; approvedCents: number; depositCents: number | null },
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE quotes SET status='approved', chosen_option_id=?3, approved_cents=?4, deposit_cents=?5,
         payment_status=CASE WHEN ?5 IS NULL THEN 'none' ELSE 'pending' END,
         approved_at=datetime('now'), decline_reason=NULL, updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND status='sent'`,
    )
    .bind(tenantId, quoteId, input.optionId, input.approvedCents, input.depositCents)
    .run();
  return result.meta.changes === 1;
}

export async function declineQuote(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  reason: string | null,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE quotes SET status='declined', decline_reason=?3, declined_at=datetime('now'),
         updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND status IN ('waiting','sent','approved')`,
    )
    .bind(tenantId, quoteId, reason)
    .run();
  return result.meta.changes === 1;
}

export async function completeQuote(
  db: D1Database,
  tenantId: string,
  quoteId: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE quotes SET status='done', done_at=datetime('now'), updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND status='approved'`,
    )
    .bind(tenantId, quoteId)
    .run();
  return result.meta.changes === 1;
}

export async function setQuoteAgreedDate(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  agreedDate: string | null,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE quotes SET agreed_date=?3, updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND status IN ('sent','approved','done')`,
    )
    .bind(tenantId, quoteId, agreedDate)
    .run();
  return result.meta.changes === 1;
}

export async function setQuotePaymentStatus(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  status: QuotePaymentStatus,
): Promise<void> {
  await db
    .prepare(
      `UPDATE quotes SET payment_status=?3, updated_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND deposit_cents IS NOT NULL`,
    )
    .bind(tenantId, quoteId, status)
    .run();
}

// --- Retomada -----------------------------------------------------------------------------------

export interface DueQuoteFollowUp {
  id: string;
  tenant_id: string;
  conversation_id: string;
  customer_name: string | null;
  service_name: string;
  /** O cliente escreveu depois do envio: a conversa seguiu e a IA cuida dela. */
  answered: number;
  /** Um atendente assumiu a conversa: o Pazo não fala por cima dele. */
  paused: number;
}

/** Orçamentos enviados, sem resposta e com a retomada vencida, em negócios com retomada ligada. */
export async function listDueQuoteFollowUps(
  db: D1Database,
  nowIso: string,
): Promise<DueQuoteFollowUp[]> {
  const { results } = await db
    .prepare(
      `SELECT q.id,q.tenant_id,q.conversation_id,q.customer_name,q.service_name,
         EXISTS (SELECT 1 FROM conversations c WHERE c.id=q.conversation_id AND c.tenant_id=q.tenant_id
           AND c.last_inbound_at IS NOT NULL AND julianday(c.last_inbound_at) > julianday(q.sent_at)) AS answered,
         coalesce((SELECT c.ai_paused FROM conversations c WHERE c.id=q.conversation_id AND c.tenant_id=q.tenant_id),1) AS paused
       FROM quotes q
       JOIN quotes_attendance qa ON qa.tenant_id=q.tenant_id AND qa.follow_up=1
       JOIN tenants t ON t.id=q.tenant_id AND t.active=1
       WHERE q.status='sent' AND q.follow_up_sent_at IS NULL AND q.follow_up_due_at IS NOT NULL
         AND q.follow_up_due_at <= ?1 AND q.conversation_id IS NOT NULL
       ORDER BY q.follow_up_due_at LIMIT 50`,
    )
    .bind(nowIso)
    .all<DueQuoteFollowUp>();
  return results;
}

export async function setQuoteFollowUpDue(
  db: D1Database,
  tenantId: string,
  quoteId: string,
  dueAt: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE quotes SET follow_up_due_at=?3
       WHERE tenant_id=?1 AND id=?2 AND status='sent' AND follow_up_sent_at IS NULL`,
    )
    .bind(tenantId, quoteId, dueAt)
    .run();
}

/** Fecha a retomada (enviada ou dispensada) para ela nunca sair duas vezes. */
export async function claimQuoteFollowUp(
  db: D1Database,
  tenantId: string,
  quoteId: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE quotes SET follow_up_sent_at=datetime('now')
       WHERE tenant_id=?1 AND id=?2 AND status='sent' AND follow_up_sent_at IS NULL`,
    )
    .bind(tenantId, quoteId)
    .run();
  return result.meta.changes === 1;
}

// --- Números do Início ----------------------------------------------------------------------------
// Parado: enviado há mais de um dia sem resposta. A retomada da IA (~20 h) já passou ou a janela
// de 24 h fechou; agora é com o dono.

export async function quotesSummary(db: D1Database, tenantId: string) {
  return (
    (await db
      .prepare(
        `SELECT
           sum(status='waiting') AS waiting,
           sum(status='sent') AS sent,
           sum(status='sent' AND sent_at <= datetime('now','-1 day')) AS stalled,
           sum(status IN ('approved','done') AND approved_at >= datetime('now','start of month')) AS approved_month,
           coalesce(sum(CASE WHEN status IN ('approved','done') AND approved_at >= datetime('now','start of month')
             THEN approved_cents END),0) AS approved_month_cents
         FROM quotes WHERE tenant_id=?1`,
      )
      .bind(tenantId)
      .first<{
        waiting: number | null;
        sent: number | null;
        stalled: number | null;
        approved_month: number | null;
        approved_month_cents: number;
      }>()) ?? { waiting: 0, sent: 0, stalled: 0, approved_month: 0, approved_month_cents: 0 }
  );
}
