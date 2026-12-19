import { conversationOnConnectedAccountSql } from '../../channels';
import type { SupportedChannel } from '../../shared/types';

// Quem vale chamar, por nicho. Cada consulta devolve `id`, o contato, a conversa, do que se trata e
// desde quando; `listPeople` completa com o nome e por onde chamar.

export type OpportunityRow = {
  total: number;
  id: string;
  name: string;
  phone: string | null;
  username: string | null;
  about: string | null;
  since: string;
  conversation_id: string | null;
  channel: SupportedChannel | null;
};

/** `now` em UTC (ISO) e `minute` no horário de Brasília (`AAAA-MM-DD HH:MM`), o da Agenda. */
type Moment = { now: string; minute: string };

const lastConversation = `(SELECT x.id FROM conversations x WHERE x.tenant_id=?1
  AND x.contact_id=p.contact_id ORDER BY julianday(x.last_inbound_at) DESC,x.id LIMIT 1)`;

/** Horário marcado daqui para a frente, para o contato da linha. */
const hasFutureAppointment = (contact: string) => `EXISTS (SELECT 1 FROM appointments f
  WHERE f.tenant_id=?1 AND f.contact_id=${contact} AND f.scheduled_at>=?3
    AND f.status IN ('awaiting_payment','scheduled','confirmed'))`;

const pastVisit = `a.contact_id IS NOT NULL AND a.scheduled_at<?3
  AND a.status IN ('scheduled','confirmed','completed')`;

/** Junta nome e canal, tira quem pediu para não ser chamado e informa o total. */
async function listPeople(
  db: D1Database,
  tenantId: string,
  moment: Moment,
  /** Tabela `id, contact_id, conversation_id, name, about, since`. */
  people: string,
  options: { quietDays: number; newestFirst: boolean; limit: number },
): Promise<OpportunityRow[]> {
  const { results } = await db
    .prepare(
      `SELECT count(*) OVER () AS total,p.id,
         coalesce(ct.name,p.name,c.contact_username,c.external_contact_id,'') AS name,
         coalesce(ct.phone,CASE WHEN c.channel='whatsapp' THEN c.external_contact_id END) AS phone,
         CASE WHEN c.channel='instagram' THEN c.contact_username END AS username,
         p.about,p.since,c.id AS conversation_id,c.channel
       FROM (${people}) p
       LEFT JOIN conversations c ON c.tenant_id=?1
         AND c.id=coalesce(p.conversation_id,${lastConversation})
       LEFT JOIN contacts ct ON ct.tenant_id=?1 AND ct.id=coalesce(p.contact_id,c.contact_id)
       WHERE coalesce(c.followup_opt_out,0)=0
         AND (?4=0 OR c.last_outbound_at IS NULL
           OR julianday(c.last_outbound_at)<julianday(?2)-?4)
       ORDER BY julianday(p.since) ${options.newestFirst ? 'DESC' : 'ASC'},p.id LIMIT ?5`,
    )
    .bind(tenantId, moment.now, moment.minute, options.quietDays, options.limit)
    .all<OpportunityRow>();
  return results;
}

/** Uma semana sem mensagem nossa: quem acabou de ser chamado não volta para a lista. */
const QUIET_DAYS = 7;

/**
 * Prazo de retorno do serviço vencido há até 60 dias, sem horário marcado. Fica fora quem disse que
 * não quer e quem o Pazo ainda vai avisar sozinho.
 */
export function returnsDue(db: D1Database, tenantId: string, moment: Moment, limit: number) {
  return listPeople(
    db,
    tenantId,
    moment,
    `SELECT v.contact_id AS id,v.contact_id,NULL AS conversation_id,NULL AS name,
         v.service_name AS about,max(v.last) AS since FROM (
       SELECT a.contact_id,a.service_id,i.name AS service_name,max(a.scheduled_at) AS last,d.return_after_days AS days
       FROM appointments a
       JOIN agenda_service_details d ON d.tenant_id=a.tenant_id AND d.item_id=a.service_id
       JOIN catalog_items i ON i.tenant_id=a.tenant_id AND i.id=a.service_id
       WHERE a.tenant_id=?1 AND ${pastVisit} AND d.return_after_days IS NOT NULL GROUP BY a.contact_id,a.service_id) v
     WHERE julianday(?3)-julianday(v.last) BETWEEN v.days AND v.days+60
       AND NOT ${hasFutureAppointment('v.contact_id')}
       AND NOT EXISTS (SELECT 1 FROM agenda_returns r WHERE r.tenant_id=?1
         AND r.contact_id=v.contact_id AND r.service_id=v.service_id
         AND r.status IN ('consented','declined'))
     GROUP BY v.contact_id`,
    { quietDays: QUIET_DAYS, newestFirst: true, limit },
  );
}

/**
 * Cliente de costume que parou: três dias diferentes ou mais, e já passou uma vez e meia do
 * intervalo dele. Depois de seis meses, não é mais quem sumiu agora.
 */
const lapsed = (days: string, minimum: number, extra = '') =>
  `SELECT d.contact_id AS id,d.contact_id,NULL AS conversation_id,NULL AS name,NULL AS about,max(d.day) AS since
   FROM (${days}) d GROUP BY d.contact_id
   HAVING count(*)>=3 AND julianday(?3)-julianday(max(d.day)) BETWEEN
     max(${minimum},1.5*(julianday(max(d.day))-julianday(min(d.day)))/(count(*)-1)) AND 180 ${extra}`;

export function lapsedVisitors(db: D1Database, tenantId: string, moment: Moment, limit: number) {
  return listPeople(
    db,
    tenantId,
    moment,
    lapsed(
      `SELECT DISTINCT a.contact_id,substr(a.scheduled_at,1,10) AS day FROM appointments a
       WHERE a.tenant_id=?1 AND ${pastVisit} AND a.scheduled_at>=date(?3,'-1 year')`,
      30,
      `AND NOT ${hasFutureAppointment('d.contact_id')}`,
    ),
    { quietDays: QUIET_DAYS, newestFirst: true, limit },
  );
}

export function lapsedBuyers(db: D1Database, tenantId: string, moment: Moment, limit: number) {
  return listPeople(
    db,
    tenantId,
    moment,
    lapsed(
      `SELECT DISTINCT o.contact_id,date(o.created_at,'-3 hours') AS day FROM orders o
       WHERE o.tenant_id=?1 AND o.contact_id IS NOT NULL
         AND o.status NOT IN ('canceled','awaiting_payment')
         AND o.created_at>=datetime(?3,'-1 year','+3 hours')`,
      14,
    ),
    { quietDays: QUIET_DAYS, newestFirst: true, limit },
  );
}

/**
 * Conversas em que o cliente parou de responder entre `from` e `to` dias atrás, sem comprar nem
 * marcar. Só conta quem conversou (duas mensagens ou mais) e ninguém chamou de novo; com
 * acompanhamento automático agendado, o Pazo já vai chamar.
 */
export function silentConversations(
  db: D1Database,
  tenantId: string,
  moment: Moment,
  days: { from: number; to: number },
  limit: number,
) {
  return listPeople(
    db,
    tenantId,
    moment,
    `SELECT s.id,s.contact_id,s.id AS conversation_id,NULL AS name,NULL AS about,s.last_inbound_at AS since
     FROM conversations s WHERE s.tenant_id=?1 AND s.crm_entered_at IS NOT NULL
       AND ${conversationOnConnectedAccountSql('s')}
       AND julianday(?2)-julianday(s.last_inbound_at) BETWEEN ${days.from} AND ${days.to}
       AND julianday(s.last_outbound_at)-julianday(s.last_inbound_at) BETWEEN 0 AND 0.5
       AND (SELECT count(*) FROM messages m WHERE m.tenant_id=?1
         AND m.conversation_id=s.id AND m.direction='in')>=2
       AND NOT EXISTS (SELECT 1 FROM crm_effective_stages e
         WHERE e.conversation_id=s.id AND e.kind IN ('won','lost'))
       AND NOT EXISTS (SELECT 1 FROM conversation_conversions v
         WHERE v.tenant_id=?1 AND v.conversation_id=s.id)
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.tenant_id=?1 AND o.status<>'canceled'
         AND (o.conversation_id=s.id OR o.contact_id=s.contact_id))
       AND NOT EXISTS (SELECT 1 FROM followup_jobs j
         WHERE j.conversation_id=s.id AND j.status IN ('pending','processing'))
       AND NOT ${hasFutureAppointment('s.contact_id')}
       AND NOT EXISTS (SELECT 1 FROM appointments n WHERE n.tenant_id=?1
         AND n.origin_conversation_id=s.id AND n.scheduled_at>=?3 AND n.status<>'canceled')`,
    { quietDays: 0, newestFirst: true, limit },
  );
}

/** Orçamentos enviados há mais de um dia, sem resposta, do mais antigo ao mais novo. */
export function stalledQuotes(db: D1Database, tenantId: string, moment: Moment, limit: number) {
  return listPeople(
    db,
    tenantId,
    moment,
    `SELECT q.id,q.contact_id,q.conversation_id,q.customer_name AS name,q.service_name AS about,q.sent_at AS since
     FROM quotes q WHERE q.tenant_id=?1 AND q.status='sent' AND julianday(q.sent_at)<=julianday(?2)-1`,
    { quietDays: 0, newestFirst: false, limit },
  );
}
