// Consultas do dia e dos gráficos do Início. Os dias são os de Brasília: as datas gravadas em UTC
// passam por `localDay`; as da Agenda já estão no horário local.
import type { HomeAiResult } from './workspace-home-contract';

/** Dia local (AAAA-MM-DD) de uma coluna gravada em UTC. */
const localDay = (column: string) => `date(${column},'-3 hours')`;
/** Começo de um dia local (parâmetro AAAA-MM-DD), em UTC. */
const dayStart = (param: string) => `datetime(${param},'+3 hours')`;
const countedOrder = "o.status NOT IN ('canceled','awaiting_payment')";

export type DayValue = { day: string; value: number; count: number };

export type HomeAppointmentRow = {
  id: number;
  scheduled_at: string;
  ends_at: string;
  contact_name: string;
  service_name: string | null;
  professional_id: number;
  professional_name: string;
  status: string;
};

/** Horários marcados para um dia, sem os cancelados. */
export async function appointmentsOnDay(db: D1Database, tenantId: string, day: string) {
  const { results } = await db
    .prepare(
      `SELECT a.id,a.scheduled_at,a.ends_at,
         a.contact_name,a.service_name,a.professional_id,
         p.name AS professional_name,a.status
       FROM appointments a JOIN business_people p ON p.id=a.professional_id AND p.tenant_id=a.tenant_id
       WHERE a.tenant_id=?1 AND a.scheduled_at>=?2 AND a.scheduled_at<date(?2,'+1 day')
         AND a.status<>'canceled' ORDER BY a.scheduled_at,a.id`,
    )
    .bind(tenantId, day)
    .all<HomeAppointmentRow>();
  return results;
}

/** O próximo horário a partir de agora e se ele é o único que o negócio já teve. */
export function nextAppointment(db: D1Database, tenantId: string, now: string) {
  return db
    .prepare(
      `SELECT a.scheduled_at,a.contact_name,a.service_name,p.name AS professional_name,
         NOT EXISTS (SELECT 1 FROM appointments o WHERE o.tenant_id=a.tenant_id AND o.id<>a.id
           AND o.status<>'canceled') AS first
       FROM appointments a JOIN business_people p ON p.id=a.professional_id AND p.tenant_id=a.tenant_id
       WHERE a.tenant_id=?1 AND a.scheduled_at>=?2
         AND a.status IN ('awaiting_payment','scheduled','confirmed')
       ORDER BY a.scheduled_at,a.id LIMIT 1`,
    )
    .bind(tenantId, now)
    .first<
      Pick<
        HomeAppointmentRow,
        'scheduled_at' | 'contact_name' | 'service_name' | 'professional_name'
      > & { first: number }
    >();
}

/** Horários por dia em `[from, to)`; `count` traz quantos foram falta. */
export async function appointmentsByDay(
  db: D1Database,
  tenantId: string,
  from: string,
  to: string,
): Promise<DayValue[]> {
  const { results } = await db
    .prepare(
      `SELECT substr(scheduled_at,1,10) AS day,count(*) AS value,sum(status='no_show') AS count
       FROM appointments WHERE tenant_id=?1 AND scheduled_at>=?2 AND scheduled_at<?3
         AND status<>'canceled' GROUP BY 1`,
    )
    .bind(tenantId, from, to)
    .all<DayValue>();
  return results;
}

/** Horários marcados até 14 dias depois de um aviso de retorno, pelo dia em que foram marcados. */
export async function returnsBookedByDay(
  db: D1Database,
  tenantId: string,
  from: string,
): Promise<DayValue[]> {
  const { results } = await db
    .prepare(
      `SELECT ${localDay('ra.created_at')} AS day,count(DISTINCT ra.id) AS value,count(*) AS count
       FROM agenda_returns rr JOIN appointments ra ON ra.tenant_id=rr.tenant_id
         AND ra.id<>rr.appointment_id AND ra.service_id=rr.service_id AND ra.status<>'canceled'
         AND (ra.contact_id=rr.contact_id OR ra.origin_conversation_id=rr.conversation_id)
         AND julianday(ra.created_at)>=julianday(rr.reminded_at)
         AND julianday(ra.created_at)<=julianday(rr.reminded_at)+14
       WHERE rr.tenant_id=?1 AND rr.status='reminded' AND ra.created_at>=${dayStart('?2')} GROUP BY 1`,
    )
    .bind(tenantId, from)
    .all<DayValue>();
  return results;
}

/** Pedidos por dia e hora de hoje e do mesmo dia da semana nas 4 semanas anteriores. */
export async function ordersByHour(db: D1Database, tenantId: string, today: string) {
  const { results } = await db
    .prepare(
      `SELECT ${localDay('o.created_at')} AS day,
         CAST(strftime('%H',o.created_at,'-3 hours') AS INTEGER) AS hour,
         count(*) AS count,sum(o.total_cents) AS cents
       FROM orders o WHERE o.tenant_id=?1 AND ${countedOrder}
         AND o.created_at>=datetime(?2,'-28 days','+3 hours')
         AND strftime('%w',o.created_at,'-3 hours')=strftime('%w',?2) GROUP BY 1,2`,
    )
    .bind(tenantId, today)
    .all<{ day: string; hour: number; count: number; cents: number }>();
  return results;
}

/** Pedidos em aberto por etapa e quantos o negócio já teve. */
export async function ordersNow(db: D1Database, tenantId: string) {
  const row = await db
    .prepare(
      `SELECT coalesce(sum(o.status='new'),0) AS new,coalesce(sum(o.status='preparing'),0) AS preparing,
         coalesce(sum(o.status='out'),0) AS out,coalesce(sum(o.status='ready'),0) AS ready,
         coalesce(sum(${countedOrder}),0) AS total FROM orders o WHERE o.tenant_id=?1`,
    )
    .bind(tenantId)
    .first<{ new: number; preparing: number; out: number; ready: number; total: number }>();
  return row ?? { new: 0, preparing: 0, out: 0, ready: 0, total: 0 };
}

/** Vendas por dia desde `from`: dos pedidos ou das vendas registradas nas conversas. */
export async function salesByDay(
  db: D1Database,
  tenantId: string,
  source: 'orders' | 'link',
  from: string,
): Promise<DayValue[]> {
  const sql =
    source === 'orders'
      ? `SELECT ${localDay('o.created_at')} AS day,sum(o.total_cents) AS value,count(*) AS count
         FROM orders o WHERE o.tenant_id=?1 AND ${countedOrder} AND o.created_at>=${dayStart('?2')} GROUP BY 1`
      : `SELECT ${localDay('v.created_at')} AS day,sum(v.value_cents) AS value,count(*) AS count
         FROM conversation_conversions v WHERE v.tenant_id=?1 AND v.created_at>=${dayStart('?2')} GROUP BY 1`;
  const { results } = await db.prepare(sql).bind(tenantId, from).all<DayValue>();
  return results;
}

/** Vendas que o negócio já registrou nas conversas. */
export async function salesEver(db: D1Database, tenantId: string): Promise<number> {
  const row = await db
    .prepare('SELECT count(*) AS total FROM conversation_conversions WHERE tenant_id=?1')
    .bind(tenantId)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

type Ranked = { label: string; value: number };

/** Os itens mais pedidos desde `from`. */
export async function topOrderItems(db: D1Database, tenantId: string, from: string) {
  const { results } = await db
    .prepare(
      `SELECT i.name AS label,sum(i.quantity) AS value FROM order_items i
       JOIN orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id
       WHERE i.tenant_id=?1 AND ${countedOrder} AND o.created_at>=${dayStart('?2')}
       GROUP BY i.name ORDER BY value DESC,label LIMIT 3`,
    )
    .bind(tenantId, from)
    .all<Ranked>();
  return results;
}

/** Contatos novos por dia desde `from`; `count` traz quantos deles já compraram. */
export async function contactsByDay(
  db: D1Database,
  tenantId: string,
  from: string,
): Promise<DayValue[]> {
  const { results } = await db
    .prepare(
      `SELECT ${localDay('c.crm_entered_at')} AS day,count(*) AS value,
         sum(EXISTS (SELECT 1 FROM conversation_conversions v
             WHERE v.tenant_id=c.tenant_id AND v.conversation_id=c.id)
           OR EXISTS (SELECT 1 FROM orders o
             WHERE o.tenant_id=c.tenant_id AND o.conversation_id=c.id AND ${countedOrder})) AS count
       FROM conversations c WHERE c.tenant_id=?1
         AND unixepoch(c.crm_entered_at)>=unixepoch(?2,'+3 hours') GROUP BY 1`,
    )
    .bind(tenantId, from)
    .all<DayValue>();
  return results;
}

/** Orçamentos em andamento por etapa. */
export async function quotesNow(db: D1Database, tenantId: string) {
  const row = await db
    .prepare(
      `SELECT coalesce(sum(status='waiting'),0) AS waiting,coalesce(sum(status='sent'),0) AS sent,
         coalesce(sum(status='approved'),0) AS approved,
         coalesce(sum(CASE WHEN status='approved' THEN approved_cents END),0) AS approved_cents
       FROM quotes WHERE tenant_id=?1 AND status IN ('waiting','sent','approved')`,
    )
    .bind(tenantId)
    .first<{ waiting: number; sent: number; approved: number; approved_cents: number }>();
  return row ?? { waiting: 0, sent: 0, approved: 0, approved_cents: 0 };
}

/** Valor dos orçamentos aprovados por dia desde `from`. */
export async function quotesApprovedByDay(
  db: D1Database,
  tenantId: string,
  from: string,
): Promise<DayValue[]> {
  const { results } = await db
    .prepare(
      `SELECT ${localDay('approved_at')} AS day,sum(approved_cents) AS value,count(*) AS count
       FROM quotes WHERE tenant_id=?1 AND status IN ('approved','done')
         AND unixepoch(approved_at)>=unixepoch(?2,'+3 hours') GROUP BY 1`,
    )
    .bind(tenantId, from)
    .all<DayValue>();
  return results;
}

/** Os serviços com mais pedidos de orçamento desde `from`. */
export async function topQuoteServices(db: D1Database, tenantId: string, from: string) {
  const { results } = await db
    .prepare(
      `SELECT service_name AS label,count(*) AS value FROM quotes
       WHERE tenant_id=?1 AND created_at>=${dayStart('?2')}
       GROUP BY service_name ORDER BY value DESC,label LIMIT 3`,
    )
    .bind(tenantId, from)
    .all<Ranked>();
  return results;
}

/** Contatos em cada etapa em aberto do Funil do dono, na ordem dele, só da conta conectada. */
export async function openStageCounts(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(
      `SELECT s.name,count(c.id) AS count FROM crm_stages s
       JOIN conversations c ON c.tenant_id=s.tenant_id
         AND (c.crm_stage_id=s.id OR (c.crm_stage_id IS NULL AND s.is_default_initial=1))
       JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=c.tenant_id AND a.status='connected'
       WHERE s.tenant_id=?1 AND s.kind='open' GROUP BY s.id ORDER BY s.position,s.id`,
    )
    .bind(tenantId)
    .all<{ name: string; count: number }>();
  return results;
}

/**
 * O que a IA fechou, por dia desde `from`. Horários: os que ela marcou (`ai_reply_key`). Pedidos: os
 * que nasceram numa conversa, porque a equipe lança sem conversa. Vendas por link: as registradas em
 * conversas que ela atendeu. Orçamentos: todos, porque só ela abre; `count` traz os aprovados.
 */
export async function aiResultsByDay(
  db: D1Database,
  tenantId: string,
  what: HomeAiResult,
  from: string,
): Promise<DayValue[]> {
  const sql: Record<HomeAiResult, string> = {
    appointments: `SELECT ${localDay('created_at')} AS day,count(*) AS value,count(*) AS count
      FROM appointments WHERE tenant_id=?1 AND ai_reply_key IS NOT NULL AND status<>'canceled'
        AND created_at>=${dayStart('?2')} GROUP BY 1`,
    orders: `SELECT ${localDay('o.created_at')} AS day,sum(o.total_cents) AS value,count(*) AS count
      FROM orders o WHERE o.tenant_id=?1 AND o.conversation_id IS NOT NULL AND ${countedOrder}
        AND o.created_at>=${dayStart('?2')} GROUP BY 1`,
    sales: `SELECT ${localDay('v.created_at')} AS day,sum(v.value_cents) AS value,count(*) AS count
      FROM conversation_conversions v JOIN conversations c ON c.id=v.conversation_id
        AND c.tenant_id=v.tenant_id AND c.crm_ai_replied=1
      WHERE v.tenant_id=?1 AND v.created_at>=${dayStart('?2')} GROUP BY 1`,
    quotes: `SELECT ${localDay('created_at')} AS day,count(*) AS value,
        sum(status IN ('approved','done')) AS count
      FROM quotes WHERE tenant_id=?1 AND created_at>=${dayStart('?2')} GROUP BY 1`,
  };
  const { results } = await db.prepare(sql[what]).bind(tenantId, from).all<DayValue>();
  return results;
}

/**
 * Conversas em que a IA respondeu, por dia desde `from`. A chave da resposta é
 * `reply:<conversa>:<mensagem>` (`replyKey`): sem o número do fim, sobra a conversa. `count`
 * traz as respondidas hoje fora do horário, quando ele é conhecido.
 */
export async function aiConversationsByDay(
  db: D1Database,
  tenantId: string,
  from: string,
  hours: { start: string; end: string } | null,
): Promise<DayValue[]> {
  const conversation = "rtrim(request_id,'0123456789')";
  const { results } = await db
    .prepare(
      `SELECT ${localDay('reserved_at')} AS day,count(DISTINCT ${conversation}) AS value,
         count(DISTINCT CASE WHEN ?3 IS NOT NULL AND (strftime('%H:%M',reserved_at,'-3 hours')<?3
           OR strftime('%H:%M',reserved_at,'-3 hours')>=?4) THEN ${conversation} END) AS count
       FROM plan_usage WHERE tenant_id=?1 AND metric='responses' AND status='completed'
         AND reserved_at>=strftime('%Y-%m-%dT%H:%M:%fZ',?2,'+3 hours') AND request_id LIKE 'reply:%'
       GROUP BY 1`,
    )
    .bind(tenantId, from, hours?.start ?? null, hours?.end ?? null)
    .all<DayValue>();
  return results;
}
