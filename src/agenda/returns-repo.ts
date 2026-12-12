// Retorno por serviço (dono: agenda). Uma linha por horário concluído de um serviço com prazo de
// retorno: "como foi?" no dia seguinte, o sim do cliente e o aviso quando chega a hora.

export type ReturnStatus =
  | 'checkin_due'
  | 'checkin_sent'
  | 'consented'
  | 'declined'
  | 'reminded'
  | 'canceled';

/** Para onde mandar pelo WhatsApp: o número do negócio e o endereço do cliente. */
export interface ReturnDelivery {
  tenant_id: string;
  contact_name: string;
  contact_phone: string | null;
  origin_channel: string;
  phone_number_id: string | null;
  waba_id: string | null;
  access_token_enc: string | null;
  origin_account_id: string | null;
  origin_contact_id: string | null;
  origin_recipient: string | null;
}

export interface ReturnCandidate extends ReturnDelivery {
  id: number;
  status: string;
  scheduled_at: string;
  service_id: string | null;
  service_name: string | null;
  contact_id: string | null;
  origin_conversation_id: string | null;
  return_after_days: number;
  opted_out: number;
}

export interface DueReturn extends ReturnDelivery {
  id: number;
  service_name: string | null;
  has_future: number;
}

// Mesma origem da confirmação de véspera: o número atual do negócio e o endereço da conversa.
const deliveryJoins = `
  INNER JOIN tenants t ON t.id = a.tenant_id
  LEFT JOIN whatsapp_accounts w ON w.tenant_id = a.tenant_id
  LEFT JOIN conversations c ON c.id = a.origin_conversation_id AND c.tenant_id = a.tenant_id
  LEFT JOIN contacts ct_appt ON ct_appt.id = a.contact_id AND ct_appt.tenant_id = a.tenant_id
  LEFT JOIN contacts ct ON ct.id = c.contact_id AND ct.tenant_id = a.tenant_id
  LEFT JOIN channel_accounts ca ON ca.id = c.channel_account_id`;

const deliveryFields = `a.tenant_id, a.contact_name, a.contact_phone, a.origin_channel,
  w.phone_number_id, w.waba_id, w.access_token_enc, ca.external_account_id AS origin_account_id,
  c.external_contact_id AS origin_contact_id,
  COALESCE(ct_appt.whatsapp_bsuid, ct_appt.phone, ct.whatsapp_bsuid, ct.phone) AS origin_recipient`;

export const RETURN_BATCH = 200;
/** Dias em que o "como foi?" espera a resposta do cliente. */
export const CHECKIN_OPEN_DAYS = 3;
/** Dias depois do prazo em que o aviso de retorno ainda pode sair. */
export const DUE_GRACE_DAYS = 14;

/**
 * Horários concluídos (ou faltas) entre `fromDay` e `toDay` com prazo de retorno e sem linha,
 * em páginas por id (`afterId`) para o cron percorrer todos.
 */
export async function listReturnCandidates(
  db: D1Database,
  fromDay: string,
  toDay: string,
  afterId: number,
  batch = RETURN_BATCH,
) {
  // LIMIT: página do cron; quem chama pede a próxima a partir do último id.
  const { results } = await db
    .prepare(
      `SELECT a.id, a.status, a.scheduled_at, a.service_id, a.service_name, a.contact_id,
         a.origin_conversation_id, d.return_after_days,
         COALESCE(c.followup_opt_out, 0) AS opted_out, ${deliveryFields}
       FROM appointments a
       INNER JOIN agenda_service_details d ON d.tenant_id = a.tenant_id AND d.item_id = a.service_id
       ${deliveryJoins}
       WHERE t.active = 1 AND d.return_after_days IS NOT NULL
         AND a.status IN ('completed','no_show')
         AND substr(a.scheduled_at, 1, 10) BETWEEN ?1 AND ?2
         AND NOT EXISTS (SELECT 1 FROM agenda_returns r WHERE r.appointment_id = a.id)
         AND a.id > ?3
       ORDER BY a.id LIMIT ?4`,
    )
    .bind(fromDay, toDay, afterId, batch)
    .all<ReturnCandidate>();
  return results;
}

export async function insertReturn(
  db: D1Database,
  row: {
    tenantId: string;
    appointmentId: number;
    conversationId: string | null;
    contactId: string | null;
    serviceId: string | null;
    serviceName: string | null;
    dueOn: string;
    status: ReturnStatus;
    checkinSentAt?: string;
  },
) {
  await db
    .prepare(
      `INSERT OR IGNORE INTO agenda_returns(tenant_id,appointment_id,conversation_id,contact_id,
         service_id,service_name,due_on,status,checkin_sent_at)
       SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9
       WHERE EXISTS (SELECT 1 FROM appointments WHERE id=?2 AND tenant_id=?1)`,
    )
    .bind(
      row.tenantId,
      row.appointmentId,
      row.conversationId,
      row.contactId,
      row.serviceId,
      row.serviceName,
      row.dueOn,
      row.status,
      row.checkinSentAt ?? null,
    )
    .run();
}

/** O cliente respondeu ao "como foi?": aceita (ou não) ser chamado no prazo. */
export async function answerReturnCheckin(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  accepted: boolean,
) {
  await db
    .prepare(
      `UPDATE agenda_returns SET status=?3, consented_at=CURRENT_TIMESTAMP
       WHERE id = (SELECT id FROM agenda_returns WHERE tenant_id=?1 AND conversation_id=?2
         AND status='checkin_sent' ORDER BY id DESC LIMIT 1)`,
    )
    .bind(tenantId, conversationId, accepted ? 'consented' : 'declined')
    .run();
}

/** "Como foi?" esperando resposta nesta conversa, com o serviço e o prazo em dias. */
export function openReturnCheckin(db: D1Database, tenantId: string, conversationId: string) {
  return db
    .prepare(
      `SELECT r.service_name,
         CAST(round(julianday(r.due_on) - julianday(substr(a.scheduled_at, 1, 10))) AS INTEGER) AS days
       FROM agenda_returns r JOIN appointments a ON a.id = r.appointment_id
       WHERE r.tenant_id=?1 AND r.conversation_id=?2 AND r.status='checkin_sent'
         AND julianday(r.checkin_sent_at) >= julianday('now') - ${CHECKIN_OPEN_DAYS}
       ORDER BY r.id DESC LIMIT 1`,
    )
    .bind(tenantId, conversationId)
    .first<{ service_name: string | null; days: number }>();
}

/**
 * Retornos aceitos cujo prazo chegou, com o aviso de que o cliente já marcou o mesmo serviço,
 * em páginas por id (`afterId`).
 */
export async function listDueReturns(
  db: D1Database,
  today: string,
  afterId: number,
  batch = RETURN_BATCH,
) {
  // LIMIT: página do cron; quem chama pede a próxima a partir do último id.
  const { results } = await db
    .prepare(
      `SELECT r.id, r.service_name, ${deliveryFields},
         EXISTS (SELECT 1 FROM appointments f
           WHERE f.tenant_id = r.tenant_id AND f.service_id = r.service_id
             AND f.status IN ('awaiting_payment','scheduled','confirmed')
             AND substr(f.scheduled_at, 1, 10) >= ?1
             AND (f.contact_id = r.contact_id OR f.origin_conversation_id = r.conversation_id
               OR (f.contact_phone IS NOT NULL AND f.contact_phone = a.contact_phone))) AS has_future
       FROM agenda_returns r
       INNER JOIN appointments a ON a.id = r.appointment_id
       ${deliveryJoins}
       WHERE t.active = 1 AND r.status = 'consented' AND r.due_on <= ?1 AND r.id > ?2
       ORDER BY r.id LIMIT ?3`,
    )
    .bind(today, afterId, batch)
    .all<DueReturn>();
  return results;
}

export async function markReturn(
  db: D1Database,
  tenantId: string,
  id: number,
  status: Extract<ReturnStatus, 'reminded' | 'canceled'>,
) {
  await db
    .prepare(
      `UPDATE agenda_returns SET status=?2,
         reminded_at=CASE WHEN ?2='reminded' THEN CURRENT_TIMESTAMP ELSE reminded_at END
       WHERE id=?1 AND tenant_id=?3 AND status='consented'`,
    )
    .bind(id, status, tenantId)
    .run();
}

/** Expressão SQL: horários marcados até 14 dias depois de um aviso de retorno, nos últimos 30 dias. */
export const returnsBookedSql = (tenantExpr: string) =>
  `(SELECT count(*) FROM agenda_returns rr JOIN appointments ra ON ra.tenant_id = rr.tenant_id
     AND ra.id <> rr.appointment_id AND ra.service_id = rr.service_id
     AND ra.status <> 'canceled'
     AND (ra.contact_id = rr.contact_id OR ra.origin_conversation_id = rr.conversation_id)
     AND julianday(ra.created_at) >= julianday(rr.reminded_at)
     AND julianday(ra.created_at) <= julianday(rr.reminded_at) + 14
   WHERE rr.tenant_id = ${tenantExpr} AND rr.status = 'reminded'
     AND julianday(rr.reminded_at) >= julianday('now') - 30)`;

/**
 * Limpeza diária de todos os negócios: "como foi?" sem resposta em 3 dias e retorno aceito que não
 * saiu em 14 dias do prazo (modelo recusado, negócio parado) deixam de valer.
 */
export async function expireReturns(db: D1Database, today: string) {
  await db
    .prepare(
      `UPDATE agenda_returns SET status='canceled'
       WHERE (status='checkin_sent'
           AND julianday(checkin_sent_at) < julianday(?1) - ${CHECKIN_OPEN_DAYS})
         OR (status='consented' AND due_on < date(?1, '-${DUE_GRACE_DAYS} days'))`,
    )
    .bind(today)
    .run();
}
