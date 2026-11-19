ALTER TABLE conversations ADD COLUMN last_inbound_msg_id INTEGER;
ALTER TABLE conversations ADD COLUMN reply_scheduled_for INTEGER;
ALTER TABLE conversations ADD COLUMN handoff_reason TEXT;
ALTER TABLE conversations ADD COLUMN handoff_at TEXT;
ALTER TABLE conversations ADD COLUMN reply_epoch INTEGER NOT NULL DEFAULT 0;

ALTER TABLE messages ADD COLUMN media_prepared INTEGER NOT NULL DEFAULT 1;
ALTER TABLE messages ADD COLUMN media_lease_until INTEGER;
ALTER TABLE messages ADD COLUMN media_lease_token TEXT;

UPDATE messages SET status='answered' WHERE direction='in' AND status='received';

CREATE INDEX conversations_reply_due ON conversations(reply_scheduled_for)
WHERE reply_scheduled_for IS NOT NULL;

CREATE TABLE workspace_templates (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  business_niche TEXT NOT NULL DEFAULT 'general',
  modules_json TEXT NOT NULL,
  bot_config_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX workspace_templates_owner_created ON workspace_templates(owner_user_id, created_at);

CREATE TABLE whatsapp_reply_runs (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  trigger_message_id INTEGER NOT NULL,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  terminal INTEGER NOT NULL DEFAULT 0,
  reply_epoch INTEGER NOT NULL,
  delivery_json TEXT,
  confirmed_parts INTEGER NOT NULL DEFAULT 0,
  sending_part INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, trigger_message_id)
);

ALTER TABLE appointments ADD COLUMN ai_reply_key TEXT;
CREATE UNIQUE INDEX appointments_ai_reply_key ON appointments(tenant_id, ai_reply_key)
WHERE ai_reply_key IS NOT NULL;

ALTER TABLE appointments ADD COLUMN ai_confirmation_key TEXT;
CREATE UNIQUE INDEX appointments_ai_confirmation_key ON appointments(tenant_id, ai_confirmation_key)
WHERE ai_confirmation_key IS NOT NULL;

CREATE TRIGGER workspace_cancel_pending_replies AFTER UPDATE OF operational_enabled ON tenants
WHEN NEW.operational_enabled = 0 BEGIN
  UPDATE messages SET status='answered'
  WHERE tenant_id=NEW.id AND direction='in' AND status='received';
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
  WHERE tenant_id=NEW.id AND reply_scheduled_for IS NOT NULL;
END;
