import { emptyWorkspaceSql } from '../../account';
import { attendanceTestedSql, graveConversationSql, productRequestsSql } from '../../attendance';
import { conversationOnConnectedAccountSql } from '../../channels';
import type { SupportedChannel } from '../../shared/types';

export type WorkspaceHomeFacts = {
  tested: number;
  attended: number;
  product_requests: number;
  still_empty: number;
  whatsapp_down: number;
  instagram_down: number;
};

/**
 * Fatos do Início que não estão no negócio hidratado: o primeiro teste como cliente, se a IA já
 * respondeu alguém, se o negócio ainda está vazio e os canais que caíram.
 */
export async function workspaceHomeFacts(
  db: D1Database,
  tenantId: string,
): Promise<WorkspaceHomeFacts> {
  // Canal que estava conectado e caiu (desconectar de propósito não é pendência).
  const down = (channel: string) => `EXISTS (SELECT 1 FROM channel_accounts a
    WHERE a.tenant_id=?1 AND a.channel='${channel}'
      AND (a.status='error' OR (a.status='connected' AND a.health_status IN ('disconnected','error'))))`;
  const row = await db
    .prepare(
      `SELECT ${attendanceTestedSql('?1')} AS tested,
        EXISTS (SELECT 1 FROM plan_usage u WHERE u.tenant_id=?1 AND u.metric='responses'
          AND u.status='completed' AND u.request_id LIKE 'reply:%') AS attended,
        ${productRequestsSql('?1')} AS product_requests,
        (${emptyWorkspaceSql('?1')}) AS still_empty,
        ${down('whatsapp')} AS whatsapp_down,
        ${down('instagram')} AS instagram_down`,
    )
    .bind(tenantId)
    .first<WorkspaceHomeFacts>();
  return row!;
}

/** Uma fila do dono: quantos casos há e os dados do mais antigo. */
export type WaitingGroup = {
  total: number;
  since: string;
  who: string | null;
  about: string | null;
  cents: number | null;
  item_id: string | null;
  conversation_id: string | null;
  channel: SupportedChannel | null;
};

const contactName = "coalesce(ct.name,c.contact_username,c.external_contact_id,'')";

/** Conversas pausadas com o cliente esperando, fora as de caso grave (que têm item próprio). */
export function waitingConversations(db: D1Database, tenantId: string) {
  return db
    .prepare(
      `SELECT count(*) OVER () AS total,c.last_inbound_at AS since,${contactName} AS who,NULL AS about,
         NULL AS cents,NULL AS item_id,c.id AS conversation_id,c.channel
       FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=c.tenant_id
       WHERE c.tenant_id=?1 AND c.ai_paused=1 AND ${conversationOnConnectedAccountSql('c')}
         AND c.handoff_at IS NOT NULL
         AND (c.last_outbound_at IS NULL OR c.last_inbound_at>c.last_outbound_at)
         AND NOT (${graveConversationSql('c')})
       ORDER BY c.last_inbound_at,c.id LIMIT 1`,
    )
    .bind(tenantId)
    .first<WaitingGroup>();
}

/** Pix que o cliente disse que pagou; `cents` soma o que tem valor. */
export function pixToCheck(db: D1Database, tenantId: string) {
  return db
    .prepare(
      `SELECT count(*) OVER () AS total,h.created_at AS since,
         CASE WHEN c.id IS NULL THEN ct.name ELSE ${contactName} END AS who,h.subject_name AS about,
         sum(h.amount_cents) OVER () AS cents,h.subject_id AS item_id,c.id AS conversation_id,c.channel
       FROM charges h LEFT JOIN conversations c ON c.id=h.conversation_id AND c.tenant_id=h.tenant_id
       LEFT JOIN contacts ct ON ct.id=coalesce(c.contact_id,h.contact_id) AND ct.tenant_id=h.tenant_id
       WHERE h.tenant_id=?1 AND h.status='informed' ORDER BY h.created_at,h.id LIMIT 1`,
    )
    .bind(tenantId)
    .first<WaitingGroup>();
}

/** Orçamentos sem preço, ou enviados há mais de um dia sem resposta. */
export function waitingQuotes(db: D1Database, tenantId: string, status: 'waiting' | 'sent') {
  const since = status === 'waiting' ? 'q.created_at' : 'q.sent_at';
  return db
    .prepare(
      `SELECT count(*) OVER () AS total,${since} AS since,q.customer_name AS who,q.service_name AS about,
         NULL AS cents,q.id AS item_id,q.conversation_id,q.channel FROM quotes q
       WHERE q.tenant_id=?1 AND q.status=?2
         AND (?2='waiting' OR unixepoch(q.sent_at)<=unixepoch('now','-1 day'))
       ORDER BY since,q.id LIMIT 1`,
    )
    .bind(tenantId, status)
    .first<WaitingGroup>();
}
