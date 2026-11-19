ALTER TABLE tenants ADD COLUMN business_niche TEXT NOT NULL DEFAULT 'general';
ALTER TABLE tenants ADD COLUMN modules_json TEXT NOT NULL DEFAULT '{"agenda":true,"crm":true,"followup":false,"tracking":true}';
ALTER TABLE plan_offers ADD COLUMN workspaces INTEGER;

UPDATE plan_offers SET published=0
WHERE published=1 AND plan_id IN ('free','pro','ultra') AND id NOT IN ('free-v1','pro-v1','ultra-v1');

UPDATE plan_offers SET name='Free',workspaces=1,responses=50,transcription=300,images=15,voice=0,monthly=0,yearly=0,published=1 WHERE id='free-v1';
UPDATE plan_offers SET name='Gestor / Solo',workspaces=3,responses=3000,transcription=3600,images=300,voice=900,monthly=19700,yearly=197000,published=1 WHERE id='pro-v1';
UPDATE plan_offers SET name='Agência',workspaces=10,responses=10000,transcription=14400,images=1000,voice=3600,monthly=49700,yearly=497000,published=1 WHERE id='ultra-v1';

UPDATE workspace_members SET role='admin'
WHERE role='owner' AND user_id IS NOT (SELECT owner_user_id FROM tenants WHERE id=workspace_id);

INSERT INTO workspace_members (workspace_id,user_id,role)
SELECT id,owner_user_id,'owner' FROM tenants WHERE owner_user_id IS NOT NULL
ON CONFLICT(workspace_id,user_id) DO UPDATE SET role='owner';

DROP TRIGGER reserve_usage_guard;
DROP TRIGGER reserve_usage_count;
DROP TRIGGER release_usage_count;
DROP TABLE usage_reservations;
DROP VIEW billing_entitlements;
DROP TRIGGER appointment_insert_guard;
DROP TRIGGER appointment_update_guard;
DROP TRIGGER professional_added;
DROP TRIGGER professional_schedule_changed;
DROP TRIGGER professional_removed;
DROP TRIGGER support_chat_reserve;

ALTER TABLE users ADD COLUMN platform_role TEXT NOT NULL DEFAULT 'user' CHECK(platform_role IN ('user','superadmin'));
UPDATE users SET platform_role='superadmin' WHERE role='superadmin';
ALTER TABLE users DROP COLUMN role;
ALTER TABLE users RENAME COLUMN platform_role TO role;

UPDATE users SET commercial_status='free' WHERE commercial_status IS NULL OR commercial_status NOT IN ('free','active','ended');
ALTER TABLE users ADD COLUMN billing_plan_status TEXT NOT NULL DEFAULT 'active' CHECK(billing_plan_status IN ('active','past_due','canceled'));
UPDATE users SET billing_plan_status=plan_status WHERE plan_status IN ('past_due','canceled');
ALTER TABLE users DROP COLUMN plan_status;
ALTER TABLE users RENAME COLUMN billing_plan_status TO plan_status;

UPDATE tenants SET bot_config=json_remove(bot_config,'$.business_kind','$.business_sector','$.business_sectors')
WHERE CASE WHEN json_valid(bot_config) THEN json_type(bot_config)='object' ELSE 0 END;

ALTER TABLE tenants DROP COLUMN business_kind;
ALTER TABLE tenants DROP COLUMN business_sector;
ALTER TABLE tenants DROP COLUMN business_sectors;
ALTER TABLE tenants DROP COLUMN uses_external_schedule;
ALTER TABLE tenants DROP COLUMN commercial_status;
ALTER TABLE tenants DROP COLUMN trial_started_at;
ALTER TABLE tenants DROP COLUMN trial_ends_at;
ALTER TABLE tenants DROP COLUMN trial_messages_used;
ALTER TABLE tenants DROP COLUMN trial_messages_limit;
ALTER TABLE tenants DROP COLUMN training_reviewed_at;
ALTER TABLE tenants DROP COLUMN plan_status;

CREATE INDEX tenants_owner_active ON tenants(owner_user_id,active);

CREATE TRIGGER appointment_insert_guard BEFORE INSERT ON appointments
WHEN NEW.status!='cancelado' BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM professionals WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND status!='cancelado'
    AND (professional_id=NEW.professional_id OR professional_id IS NULL)
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;

CREATE TRIGGER appointment_update_guard BEFORE UPDATE ON appointments
WHEN NEW.status!='cancelado' AND (NEW.scheduled_at IS NOT OLD.scheduled_at OR NEW.ends_at IS NOT OLD.ends_at
  OR NEW.professional_id IS NOT OLD.professional_id OR OLD.status='cancelado') BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM professionals WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND id!=NEW.id AND status!='cancelado'
    AND (professional_id=NEW.professional_id OR professional_id IS NULL)
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;

CREATE TRIGGER professional_added AFTER INSERT ON professionals BEGIN
  UPDATE tenants SET agenda_ready_at=NULL WHERE id=NEW.tenant_id;
END;
CREATE TRIGGER professional_schedule_changed AFTER UPDATE OF working_days,start_hour,end_hour,break_start,break_end,active,procedures_json ON professionals BEGIN
  UPDATE tenants SET agenda_ready_at=NULL WHERE id=NEW.tenant_id;
END;
CREATE TRIGGER professional_removed AFTER DELETE ON professionals BEGIN
  UPDATE tenants SET agenda_ready_at=NULL WHERE id=OLD.tenant_id;
END;

CREATE TRIGGER support_chat_reserve BEFORE INSERT ON support_chat_requests BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users u JOIN tenants t ON t.id=NEW.tenant_id
    LEFT JOIN workspace_members wm ON wm.workspace_id=t.id AND wm.user_id=u.id
    WHERE u.id=NEW.user_id AND t.id=NEW.tenant_id AND u.active=1 AND t.active=1
      AND (t.owner_user_id=u.id OR wm.role IS NOT NULL)
      AND (t.owner_user_id IS u.id OR COALESCE(wm.role IN ('owner','admin'),0))=NEW.access_level
      AND (NEW.kind!='simulation' OR NEW.access_level=1))
    THEN RAISE(ABORT,'SUPPORT_ACCESS_CHANGED') END;
  SELECT CASE WHEN NEW.kind='support' AND NOT EXISTS(SELECT 1 FROM support_threads th
    WHERE th.id=NEW.thread_id AND th.active=1
      AND th.tenant_id=NEW.tenant_id AND th.user_id=NEW.user_id AND th.access_level=NEW.access_level)
    THEN RAISE(ABORT,'SUPPORT_THREAD_CHANGED') END;
  SELECT CASE WHEN NEW.status='pending' AND EXISTS(SELECT 1 FROM support_chat_requests
    WHERE tenant_id=NEW.tenant_id AND user_id=NEW.user_id AND status='pending' AND lease_until>NEW.updated_at)
    THEN RAISE(ABORT,'SUPPORT_BUSY') END;
  SELECT CASE WHEN NEW.status='pending' AND (SELECT COUNT(*) FROM support_chat_requests
    WHERE tenant_id=NEW.tenant_id AND status='pending' AND lease_until>NEW.updated_at)>=4
    THEN RAISE(ABORT,'SUPPORT_BUSY') END;
  SELECT CASE WHEN (SELECT COUNT(*) FROM support_chat_attempts WHERE tenant_id=NEW.tenant_id AND at>NEW.updated_at-60000)>=40
    OR (SELECT COUNT(*) FROM support_chat_attempts WHERE tenant_id=NEW.tenant_id AND user_id=NEW.user_id AND at>NEW.updated_at-60000)>=12
    THEN RAISE(ABORT,'SUPPORT_RATE_LIMIT') END;
END;
