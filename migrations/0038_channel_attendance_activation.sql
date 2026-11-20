ALTER TABLE tenants ADD COLUMN whatsapp_ai_enabled INTEGER NOT NULL DEFAULT 0 CHECK (whatsapp_ai_enabled IN (0, 1));
ALTER TABLE tenants ADD COLUMN whatsapp_ai_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN agenda_reviewed_at TEXT;
ALTER TABLE channel_accounts ADD COLUMN ai_enabled INTEGER NOT NULL DEFAULT 0 CHECK (ai_enabled IN (0, 1));
ALTER TABLE channel_accounts ADD COLUMN ai_version INTEGER NOT NULL DEFAULT 0;

UPDATE tenants SET agenda_reviewed_at=agenda_ready_at WHERE schedule_mode IN ('dedicated','external_manual');
UPDATE tenants SET operational_enabled=0 WHERE operational_enabled=1;
UPDATE plan_usage SET status='released' WHERE status='reserved' AND request_id IN (
  SELECT 'reply:' || conversation_id || ':' || trigger_message_id FROM whatsapp_reply_runs
  WHERE terminal=0 AND sending_part IS NULL
);
UPDATE whatsapp_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,delivery_json=NULL
  WHERE terminal=0 AND sending_part IS NULL;

DROP TRIGGER workspace_cancel_pending_replies;
DROP TRIGGER instagram_cancel_pending_replies;
DROP TRIGGER followup_workspace_guard;
ALTER TABLE tenants DROP COLUMN operational_enabled;

CREATE TRIGGER whatsapp_revoke_ai_connection AFTER UPDATE OF phone_number_id,waba_id,wa_health_status ON tenants
WHEN NEW.phone_number_id IS NOT OLD.phone_number_id OR NEW.waba_id IS NOT OLD.waba_id
  OR (OLD.wa_health_status<>'disconnected' AND NEW.wa_health_status='disconnected')
BEGIN
  UPDATE tenants SET whatsapp_ai_enabled=0,whatsapp_ai_version=whatsapp_ai_version+1 WHERE id=NEW.id;
END;

CREATE TRIGGER whatsapp_cancel_paused_replies AFTER UPDATE OF whatsapp_ai_enabled ON tenants
WHEN OLD.whatsapp_ai_enabled=1 AND NEW.whatsapp_ai_enabled=0 BEGIN
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
    WHERE tenant_id=NEW.id AND channel='whatsapp' AND reply_scheduled_for IS NOT NULL;
  UPDATE messages SET status='answered'
    WHERE tenant_id=NEW.id AND channel='whatsapp' AND direction='in' AND status='received';
  UPDATE plan_usage SET status='released'
    WHERE tenant_id=NEW.id AND status='reserved' AND request_id IN (
      SELECT 'reply:' || r.conversation_id || ':' || r.trigger_message_id
      FROM whatsapp_reply_runs r JOIN conversations c ON c.id=r.conversation_id
      WHERE c.tenant_id=NEW.id AND c.channel='whatsapp' AND r.terminal=0 AND r.sending_part IS NULL
    );
  UPDATE whatsapp_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,delivery_json=NULL
    WHERE terminal=0 AND sending_part IS NULL AND conversation_id IN (
      SELECT id FROM conversations WHERE tenant_id=NEW.id AND channel='whatsapp');
END;

CREATE TRIGGER instagram_revoke_ai_connection AFTER UPDATE OF status,connection_version ON channel_accounts
WHEN OLD.channel='instagram' AND (NEW.connection_version<>OLD.connection_version
  OR (OLD.status='connected' AND NEW.status<>'connected'))
BEGIN
  UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1 WHERE id=NEW.id;
END;

CREATE TRIGGER instagram_cancel_paused_replies AFTER UPDATE OF status,ai_enabled ON channel_accounts
WHEN OLD.channel='instagram' AND ((OLD.ai_enabled=1 AND NEW.ai_enabled=0)
  OR (OLD.ai_enabled=0 AND OLD.status='connected' AND NEW.status<>'connected')) BEGIN
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
    WHERE channel_account_id=OLD.id AND channel='instagram';
  UPDATE messages SET status='answered'
    WHERE channel_account_id=OLD.id AND channel='instagram' AND direction='in' AND status='received';
  UPDATE plan_usage SET status='released'
    WHERE tenant_id=OLD.tenant_id AND status='reserved' AND request_id IN (
      SELECT 'reply:' || r.conversation_id || ':' || r.trigger_message_id
      FROM whatsapp_reply_runs r JOIN conversations c ON c.id=r.conversation_id
      WHERE c.channel_account_id=OLD.id AND r.terminal=0 AND r.sending_part IS NULL
    );
  UPDATE whatsapp_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,delivery_json=NULL
    WHERE terminal=0 AND sending_part IS NULL AND conversation_id IN (
      SELECT id FROM conversations WHERE channel_account_id=OLD.id);
END;

CREATE TRIGGER followup_workspace_guard AFTER UPDATE OF whatsapp_ai_enabled,active,modules_json,phone_number_id,waba_id ON tenants
WHEN NEW.whatsapp_ai_enabled<>1 OR NEW.active<>1 OR coalesce(json_extract(
  CASE WHEN json_valid(NEW.modules_json) THEN NEW.modules_json END,'$.followup'),0)<>1
  OR NEW.phone_number_id IS NOT OLD.phone_number_id OR NEW.waba_id IS NOT OLD.waba_id
BEGIN
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END, cancel_reason=CASE
    WHEN NEW.phone_number_id IS NOT OLD.phone_number_id OR NEW.waba_id IS NOT OLD.waba_id THEN 'account_changed'
    WHEN NEW.whatsapp_ai_enabled<>1 OR NEW.active<>1 THEN 'workspace_paused' ELSE 'module_disabled' END,
    stop_after_send=1,updated_at=unixepoch('now')*1000
  WHERE tenant_id=NEW.id AND status IN ('pending','processing');
END;
