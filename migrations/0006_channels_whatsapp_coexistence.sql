ALTER TABLE tenants ADD COLUMN wa_connection_generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN wa_connection_mode TEXT CHECK (wa_connection_mode IN ('cloud','coexistence'));
ALTER TABLE tenants ADD COLUMN wa_registration_pin_enc TEXT;
ALTER TABLE messages ADD COLUMN wa_origin TEXT NOT NULL DEFAULT 'live' CHECK (wa_origin IN ('live','history','business_app'));

CREATE TABLE whatsapp_signup_attempts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  token_enc TEXT,
  messaging_account_ids TEXT,
  phone_number_id TEXT,
  waba_id TEXT,
  is_on_biz_app INTEGER CHECK (is_on_biz_app IN (0,1)),
  subscribed INTEGER NOT NULL DEFAULT 0,
  registered INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX whatsapp_signup_claim_phone ON whatsapp_signup_attempts(phone_number_id) WHERE waba_id IS NOT NULL;
CREATE INDEX whatsapp_signup_expiry ON whatsapp_signup_attempts(expires_at);

CREATE TABLE whatsapp_registration_pins (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  pin_enc TEXT NOT NULL,
  PRIMARY KEY (tenant_id,phone_number_id)
);

CREATE TABLE whatsapp_pin_limits (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE TABLE whatsapp_sync (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('history','smb_app_state_sync')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','requesting','syncing','complete','declined','failed','canceled')),
  requested_by INTEGER NOT NULL,
  deadline INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  request_id TEXT,
  progress INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id,generation,kind)
);
CREATE INDEX whatsapp_sync_pending ON whatsapp_sync(status,deadline);

CREATE TABLE whatsapp_contacts (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  phone TEXT,
  name TEXT,
  username TEXT,
  updated_at INTEGER NOT NULL,
  removed INTEGER NOT NULL CHECK (removed IN (0,1)),
  PRIMARY KEY (tenant_id,phone_number_id,contact_id)
);

CREATE TABLE whatsapp_import_batches (
  object_key TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  phone_number_id TEXT NOT NULL,
  waba_id TEXT NOT NULL,
  field TEXT NOT NULL CHECK (field IN ('history','smb_app_state_sync','smb_message_echoes')),
  position INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT
);
CREATE INDEX whatsapp_import_batch_expiry ON whatsapp_import_batches(expires_at);
CREATE INDEX whatsapp_message_order ON messages(conversation_id,julianday(created_at),id);

CREATE TABLE whatsapp_history_media (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  media_type TEXT NOT NULL,
  caption TEXT,
  PRIMARY KEY (tenant_id,generation,message_id)
);

DROP TRIGGER crm_record_inbound;
DROP TRIGGER crm_record_outbound;
CREATE TRIGGER crm_record_inbound AFTER INSERT ON messages
WHEN NEW.wa_origin<>'history' AND NEW.direction='in' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE conversations SET crm_entered_at=coalesce(crm_entered_at,NEW.provider_received_at,NEW.created_at),
    crm_stage_id=coalesce(crm_stage_id,(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_default_initial=1
      AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id))),
    stage_updated_at=CASE WHEN crm_stage_id IS NULL AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
      THEN NEW.created_at ELSE stage_updated_at END,
    followup_anchor_msg_id=CASE WHEN NEW.channel='whatsapp' AND NEW.provider_received_at IS NOT NULL
      AND (last_inbound_at IS NULL OR julianday(NEW.provider_received_at)>julianday(last_inbound_at)
        OR (followup_anchor_msg_id IS NOT NULL AND julianday(NEW.provider_received_at)=julianday(last_inbound_at))) THEN NEW.id ELSE NULL END,
    last_inbound_at=CASE WHEN NEW.provider_received_at IS NOT NULL
      AND (last_inbound_at IS NULL OR julianday(NEW.provider_received_at)>=julianday(last_inbound_at))
      THEN NEW.provider_received_at ELSE last_inbound_at END,
    followup_opt_out=CASE WHEN NEW.followup_stop_requested=1 THEN 1 ELSE followup_opt_out END
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id;
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
    cancel_reason=CASE WHEN NEW.followup_stop_requested=1 THEN 'opt_out' ELSE 'contact_replied' END,
    stop_after_send=1,updated_at=unixepoch('now')*1000
  WHERE conversation_id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND status IN ('pending','processing');
END;
CREATE TRIGGER crm_record_outbound AFTER INSERT ON messages
WHEN NEW.wa_origin<>'history' AND NEW.direction='out' AND NEW.conversation_id IS NOT NULL AND NEW.external_message_id IS NOT NULL
  AND NEW.external_message_id NOT GLOB 'human_*'
BEGIN
  UPDATE conversations SET last_outbound_at=NEW.created_at WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND (last_outbound_at IS NULL OR julianday(NEW.created_at)>=julianday(last_outbound_at));
END;
