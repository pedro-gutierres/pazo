-- Etapa de qualificação automática: a primeira resposta de qualificação leva o lead de Novo para essa etapa.
ALTER TABLE crm_stages ADD COLUMN is_system_qualifying INTEGER NOT NULL DEFAULT 0
  CHECK(is_system_qualifying IN (0,1) AND (is_system_qualifying=0 OR kind='open'));
CREATE UNIQUE INDEX crm_stages_qualifying ON crm_stages(tenant_id) WHERE is_system_qualifying=1;
UPDATE crm_stages SET is_system_qualifying=1
WHERE slug='qualificando' AND kind='open' AND is_default_initial=0 AND is_system_booking=0;
CREATE TRIGGER crm_qualifying_stage AFTER INSERT ON attendance_qualification_evidence
BEGIN
  UPDATE conversations SET crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_qualifying=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND is_default_initial=1)
    AND EXISTS (SELECT 1 FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_qualifying=1);
END;
DROP TRIGGER crm_seed_workspace;
CREATE TRIGGER crm_seed_workspace AFTER INSERT ON tenants
BEGIN
  INSERT INTO crm_stages(id,tenant_id,name,slug,position,kind,color,is_default_initial,is_system_qualifying,is_system_booking)
  SELECT lower(hex(randomblob(16))),NEW.id,name,slug,position,kind,color,position=0,position=1,position=2 FROM crm_seed_stages;
  INSERT INTO crm_settings(tenant_id) VALUES(NEW.id);
END;
