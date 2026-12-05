// Peças de gravação do CRM que outros domínios põem no mesmo lote (`batch`) da própria gravação:
// rastreamento da mensagem recebida, evento de transferência, avanço de etapa, etiquetas da IA e
// descadastro do follow-up, conversa perdida. Cada peça recebe a condição de quem chama (`SqlGuard`)
// e só grava enquanto ela valer.
import { ALWAYS, paramAfter, type SqlGuard } from '../shared/sql-guard';
import type { TextTrackingRule } from './tracking-contract';

/** O que a captura precisa saber da conversa que recebeu a mensagem. */
export type TrackedConversation = {
  id: string;
  tenant_id: string;
  channel: string;
  tracking_text_seen: number;
  attribution_source: string | null;
};

/**
 * Registra a chegada para o rastreamento: origem do anúncio (`referral`) ou a primeira regra de
 * texto que casar. Grava só se o comando anterior do lote inseriu a mensagem (`changes()=1`).
 */
export async function captureInboundTrackingStatement(
  db: D1Database,
  conversation: TrackedConversation,
  messageId: string,
  occurredAt: string,
  text?: string | null,
  referral?: object | null,
) {
  const isText = Boolean(text?.trim());
  let rulesVersion = '[]';
  let rule: TextTrackingRule | undefined;
  if (
    text &&
    isText &&
    !referral &&
    (conversation.tracking_text_seen === 0 ||
      (conversation.channel === 'instagram' && conversation.attribution_source === null))
  ) {
    rulesVersion =
      (await db
        .prepare('SELECT text_rules_json FROM workspace_tracking_configs WHERE tenant_id=?1')
        .bind(conversation.tenant_id)
        .first<string>('text_rules_json')) ?? '[]';
    const lower = text.toLowerCase();
    rule = (JSON.parse(rulesVersion) as TextTrackingRule[]).find((item) =>
      lower.includes(item.matchText.toLowerCase()),
    );
  }
  return db
    .prepare(`INSERT INTO tracking_inbound(id,tenant_id,conversation_id,message_id,occurred_at,is_text,referral_json,rule_json,rules_version)
      SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9 WHERE changes()=1`)
    .bind(
      crypto.randomUUID(),
      conversation.tenant_id,
      conversation.id,
      messageId,
      occurredAt,
      Number(isText),
      referral ? JSON.stringify(referral) : null,
      rule ? JSON.stringify(rule) : null,
      rulesVersion,
    );
}

/** Evento "ai.handoff" (lead qualificado na CAPI) das conversas que atendem a condição. */
export function aiHandoffEventStatement(
  db: D1Database,
  input: { triggerMessageId: number | string; occurredAt: string; conversations: SqlGuard },
) {
  const at = paramAfter(input.conversations);
  return db
    .prepare(`INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,capi_event,capi_flag)
      SELECT tenant_id,id,'handoff:'||id||':'||${at(1)},${at(2)},'ai.handoff','QualifiedLead','qualified_on_handoff'
      FROM conversations WHERE ${input.conversations.sql}`)
    .bind(...input.conversations.binds, input.triggerMessageId, input.occurredAt);
}

/**
 * Primeira resposta da IA: marca a conversa e, se ela ainda está na etapa inicial padrão, avança
 * para a próxima etapa aberta do Funil.
 */
export function advanceStageAfterAiReplyStatement(
  db: D1Database,
  input: { conversationId: string; tenantId: string; guard?: SqlGuard },
) {
  const guard = input.guard ?? ALWAYS;
  const at = paramAfter(guard);
  return db
    .prepare(`WITH next_stage AS MATERIALIZED (SELECT candidate.id FROM crm_stages candidate
      JOIN crm_effective_stages current ON current.conversation_id=${at(1)} AND current.is_default_initial=1
      JOIN crm_stages initial ON initial.id=current.stage_id
      WHERE candidate.tenant_id=${at(2)} AND candidate.kind='open' AND candidate.position>initial.position
        AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=${at(2)})
      ORDER BY candidate.position,candidate.id LIMIT 1)
      UPDATE conversations SET crm_stage_id=coalesce((SELECT id FROM next_stage),crm_stage_id),crm_ai_replied=1,
        stage_updated_at=CASE WHEN EXISTS(SELECT 1 FROM next_stage) THEN datetime('now') ELSE stage_updated_at END
      WHERE id=${at(1)} AND tenant_id=${at(2)} AND crm_ai_replied=0 AND (${guard.sql})`)
    .bind(...guard.binds, input.conversationId, input.tenantId);
}

/** Cria as etiquetas sugeridas pela IA (até 3, já normalizadas) e as aplica à conversa. */
export function applyAiTagsStatements(
  db: D1Database,
  input: { conversationId: string; tenantId: string; tags: readonly string[]; guard?: SqlGuard },
) {
  const guard = input.guard ?? ALWAYS;
  const at = paramAfter(guard);
  const binds = [...guard.binds, input.conversationId, input.tenantId, JSON.stringify(input.tags)];
  return [
    db
      .prepare(`INSERT INTO crm_tags(id,tenant_id,name,source)
        SELECT lower(hex(randomblob(16))),${at(2)},value,'ai' FROM json_each(${at(3)})
        WHERE (${guard.sql}) AND EXISTS(SELECT 1 FROM crm_workspaces WHERE id=${at(2)})
        ON CONFLICT(tenant_id,name) DO NOTHING`)
      .bind(...binds),
    db
      .prepare(`INSERT INTO conversation_tags(tenant_id,conversation_id,tag_id,applied_by)
        SELECT ${at(2)},${at(1)},id,'ai' FROM crm_tags
        WHERE tenant_id=${at(2)} AND name IN (SELECT value FROM json_each(${at(3)}))
          AND (${guard.sql}) AND EXISTS(SELECT 1 FROM crm_workspaces WHERE id=${at(2)})
        ON CONFLICT(conversation_id,tag_id) DO NOTHING`)
      .bind(...binds),
  ];
}

/** Leva a conversa ainda aberta no Funil para a primeira etapa de perda, com o motivo. */
export function markConversationLostStatement(
  db: D1Database,
  input: { conversationId: string; tenantId: string; reason: string; guard?: SqlGuard },
) {
  const guard = input.guard ?? ALWAYS;
  const at = paramAfter(guard);
  return db
    .prepare(
      `UPDATE conversations SET lost_reason=${at(3)},lost_notes=NULL,stage_updated_at=datetime('now'),
      crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=${at(2)} AND kind='lost' ORDER BY position,id LIMIT 1)
      WHERE id=${at(1)} AND tenant_id=${at(2)} AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=${at(2)})
        AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=${at(1)} AND kind='open')
        AND (${guard.sql})`,
    )
    .bind(...guard.binds, input.conversationId, input.tenantId, input.reason);
}

/** O contato pediu para não receber mais follow-up. */
export function followupOptOutStatement(
  db: D1Database,
  input: { conversationId: string; tenantId: string; guard?: SqlGuard },
) {
  const guard = input.guard ?? ALWAYS;
  const at = paramAfter(guard);
  return db
    .prepare(
      `UPDATE conversations SET followup_opt_out=1 WHERE id=${at(1)} AND tenant_id=${at(2)} AND (${guard.sql})`,
    )
    .bind(...guard.binds, input.conversationId, input.tenantId);
}
