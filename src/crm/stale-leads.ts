// Lead aberto sem resposta do contato há 15 dias sai do funil ativo como "Sem resposta".
// Se o contato voltar a falar, o gatilho crm_reopen_lost_on_inbound reabre o lead.
export const staleLeadDays = 15;
export const staleLeadReason = 'Sem resposta';

export async function expireStaleLeads(db: D1Database, now = Date.now()) {
  const cutoff = new Date(now - staleLeadDays * 86_400_000).toISOString();
  const result = await db
    .prepare(`UPDATE conversations SET lost_reason=?2,lost_notes=NULL,stage_updated_at=datetime('now'),
      crm_stage_id=(SELECT id FROM crm_stages s WHERE s.tenant_id=conversations.tenant_id AND s.kind='lost' ORDER BY s.position,s.id LIMIT 1)
    WHERE crm_entered_at IS NOT NULL
      AND tenant_id IN (SELECT id FROM crm_workspaces)
      AND julianday(coalesce(last_inbound_at,crm_entered_at))<julianday(?1)
      AND julianday(coalesce(stage_updated_at,crm_entered_at))<julianday(?1)
      AND EXISTS (SELECT 1 FROM crm_effective_stages e JOIN crm_stages s ON s.id=e.stage_id
        WHERE e.conversation_id=conversations.id AND e.kind='open' AND s.is_system_booking=0)
      AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=conversations.id
        AND m.direction='in' AND julianday(m.created_at)>=julianday(?1))
      AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.origin_conversation_id=conversations.id
        AND a.status IN ('agendado','pre_agendado','confirmado'))
      AND NOT EXISTS (SELECT 1 FROM payment_claims p WHERE p.conversation_id=conversations.id AND p.status='pending')
      AND EXISTS (SELECT 1 FROM crm_stages s WHERE s.tenant_id=conversations.tenant_id AND s.kind='lost')`)
    .bind(cutoff, staleLeadReason)
    .run();
  return { expired: result.meta.changes ?? 0 };
}
