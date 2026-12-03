-- Novo ciclo do lead: cliente que volta reabre o funil; o valor do lead conta só o ciclo atual.
ALTER TABLE conversations ADD COLUMN crm_cycle_started_at TEXT;
DROP TRIGGER crm_booking_stage;
CREATE TRIGGER crm_booking_stage AFTER INSERT ON appointments
WHEN NEW.origin_conversation_id IS NOT NULL AND NEW.status<>'cancelado'
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL
  WHERE id=NEW.origin_conversation_id AND tenant_id=NEW.tenant_id AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.origin_conversation_id AND kind IN ('won','lost'));
  UPDATE conversations SET crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.origin_conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND crm_stage_id IS NOT (SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1)
    AND EXISTS (SELECT 1 FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1);
END;
DROP TRIGGER crm_qualifying_stage;
CREATE TRIGGER crm_qualifying_stage AFTER INSERT ON attendance_qualification_evidence
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND kind IN ('won'));
  UPDATE conversations SET crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_qualifying=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id
      AND (is_default_initial=1 OR kind='won'))
    AND EXISTS (SELECT 1 FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_qualifying=1);
END;
DROP TRIGGER crm_sale_stage;
CREATE TRIGGER crm_sale_stage AFTER INSERT ON conversation_conversions
BEGIN
  UPDATE conversations SET deal_value_cents=(SELECT sum(v.value_cents) FROM conversation_conversions v
      WHERE v.tenant_id=NEW.tenant_id AND v.conversation_id=NEW.conversation_id
        AND v.created_at>=coalesce(crm_cycle_started_at,'')),
    crm_stage_id=CASE WHEN (SELECT kind FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id)='open'
      THEN (SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND kind='won' ORDER BY position,id LIMIT 1) ELSE crm_stage_id END,
    stage_updated_at=CASE WHEN (SELECT kind FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id)='open'
      THEN NEW.created_at ELSE stage_updated_at END
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id);
END;
CREATE TRIGGER crm_reopen_lost_on_inbound AFTER INSERT ON messages
WHEN NEW.wa_origin<>'history' AND NEW.direction='in' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL,
    crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_default_initial=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND kind='lost')
    AND julianday(coalesce(NEW.provider_received_at,NEW.created_at))>=julianday(coalesce(stage_updated_at,''));
END;
CREATE TRIGGER crm_claim_new_cycle AFTER INSERT ON payment_claims
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL,
    crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_default_initial=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND kind='won');
END;
