import { emptyWorkspaceSql } from '../../account';
import { conversationOnConnectedAccountSql } from '../../channels';
import { returnsBookedSql } from '../../agenda';
import {
  attendanceTestedSql,
  graveCasesSql,
  openOwnerQuestionsSql,
  productRequestsSql,
} from '../../attendance';

export type WorkspaceHomeFacts = {
  tested: number;
  product_requests: number;
  still_empty: number;
  pix_to_check: number;
  waiting_conversations: number;
  whatsapp_down: number;
  instagram_down: number;
  owner_questions: number;
  grave_cases: number;
  returns_booked: number;
};

/**
 * Fatos do Início que não estão no negócio hidratado: o primeiro teste como cliente, se o
 * negócio ainda está vazio e as pendências que esperam o dono agora.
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
              ${productRequestsSql('?1')} AS product_requests,
        (${emptyWorkspaceSql('?1')}) AS still_empty,
        (SELECT count(*) FROM charges ch WHERE ch.tenant_id=?1 AND ch.status='informed') AS pix_to_check,
        (SELECT count(*) FROM conversations c WHERE c.tenant_id=?1 AND c.ai_paused=1
          AND ${conversationOnConnectedAccountSql('c')}
          AND c.handoff_at IS NOT NULL
          AND (c.last_outbound_at IS NULL OR c.last_inbound_at>c.last_outbound_at)) AS waiting_conversations,
        ${down('whatsapp')} AS whatsapp_down,
        ${down('instagram')} AS instagram_down,
        ${openOwnerQuestionsSql('?1')} AS owner_questions,
        ${graveCasesSql('?1')} AS grave_cases,
        ${returnsBookedSql('?1')} AS returns_booked`,
    )
    .bind(tenantId)
    .first<WorkspaceHomeFacts>();
  return (
    row ?? {
      tested: 0,
      product_requests: 0,
      still_empty: 0,
      pix_to_check: 0,
      waiting_conversations: 0,
      whatsapp_down: 0,
      instagram_down: 0,
      owner_questions: 0,
      grave_cases: 0,
      returns_booked: 0,
    }
  );
}
