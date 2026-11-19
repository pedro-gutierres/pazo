CREATE TABLE crm_stages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('open','won','lost')),
  color TEXT NOT NULL,
  is_default_initial INTEGER NOT NULL DEFAULT 0 CHECK(is_default_initial IN (0,1)),
  is_system_booking INTEGER NOT NULL DEFAULT 0 CHECK(is_system_booking IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK(kind='open' OR (is_default_initial=0 AND is_system_booking=0)),
  UNIQUE(tenant_id,slug)
);
CREATE INDEX crm_stages_order ON crm_stages(tenant_id,position,id);
CREATE UNIQUE INDEX crm_stages_initial ON crm_stages(tenant_id) WHERE is_default_initial=1;
CREATE UNIQUE INDEX crm_stages_booking ON crm_stages(tenant_id) WHERE is_system_booking=1;

CREATE TABLE crm_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  revision TEXT NOT NULL DEFAULT '',
  lost_reasons_json TEXT NOT NULL DEFAULT '["Preço","Sem resposta","Fechou com concorrente","Fora do perfil","Outro"]'
);

CREATE VIEW crm_seed_stages(position,name,slug,kind,color) AS
SELECT 0,'Novo','novo','open','#64748b' UNION ALL
SELECT 1,'Qualificando','qualificando','open','#2563eb' UNION ALL
SELECT 2,'Agendado','agendado','open','#7c3aed' UNION ALL
SELECT 3,'Fechado','fechado','won','#15803d' UNION ALL
SELECT 4,'Perdido','perdido','lost','#b91c1c';

INSERT INTO crm_stages(id,tenant_id,name,slug,position,kind,color,is_default_initial,is_system_booking)
SELECT lower(hex(randomblob(16))),t.id,s.name,s.slug,s.position,s.kind,s.color,s.position=0,s.position=2
FROM tenants t CROSS JOIN crm_seed_stages s;
INSERT INTO crm_settings(tenant_id) SELECT id FROM tenants;

CREATE TRIGGER crm_seed_workspace AFTER INSERT ON tenants
BEGIN
  INSERT INTO crm_stages(id,tenant_id,name,slug,position,kind,color,is_default_initial,is_system_booking)
  SELECT lower(hex(randomblob(16))),NEW.id,name,slug,position,kind,color,position=0,position=2 FROM crm_seed_stages;
  INSERT INTO crm_settings(tenant_id) VALUES(NEW.id);
END;

ALTER TABLE conversations ADD COLUMN crm_stage_id TEXT REFERENCES crm_stages(id);
ALTER TABLE conversations ADD COLUMN deal_value_cents INTEGER CHECK(deal_value_cents>=0);
ALTER TABLE conversations ADD COLUMN lost_reason TEXT;
ALTER TABLE conversations ADD COLUMN lost_notes TEXT;
ALTER TABLE conversations ADD COLUMN stage_updated_at TEXT;
ALTER TABLE conversations ADD COLUMN crm_entered_at TEXT;
ALTER TABLE conversations ADD COLUMN crm_ai_replied INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN last_inbound_at TEXT;
ALTER TABLE conversations ADD COLUMN last_outbound_at TEXT;
ALTER TABLE conversations ADD COLUMN followup_anchor_msg_id INTEGER;
ALTER TABLE conversations ADD COLUMN followup_paused INTEGER NOT NULL DEFAULT 0 CHECK(followup_paused IN (0,1));
ALTER TABLE conversations ADD COLUMN followup_opt_out INTEGER NOT NULL DEFAULT 0 CHECK(followup_opt_out IN (0,1));
ALTER TABLE conversations ADD COLUMN followup_consent_at TEXT;
ALTER TABLE conversations ADD COLUMN followup_consent_source TEXT;
ALTER TABLE conversations ADD COLUMN followup_consent_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD COLUMN followup_consent_waba_id TEXT;
ALTER TABLE messages ADD COLUMN provider_received_at TEXT;
ALTER TABLE messages ADD COLUMN followup_stop_requested INTEGER NOT NULL DEFAULT 0;
ALTER TABLE whatsapp_reply_runs ADD COLUMN last_confirmed_at INTEGER;

WITH history AS MATERIALIZED (
  SELECT conversation_id, min(CASE WHEN direction='in' THEN created_at END) AS entered,
    max(CASE WHEN direction='in' THEN created_at END) AS inbound,
    max(CASE WHEN direction='out' THEN created_at END) AS outbound
  FROM messages WHERE conversation_id IS NOT NULL GROUP BY conversation_id
)
UPDATE conversations SET crm_entered_at=history.entered,last_inbound_at=history.inbound,last_outbound_at=history.outbound,
  crm_ai_replied=EXISTS(SELECT 1 FROM whatsapp_reply_runs WHERE conversation_id=conversations.id AND confirmed_parts>0)
  FROM history WHERE history.conversation_id=conversations.id;

CREATE INDEX crm_cards ON conversations(tenant_id,crm_entered_at DESC,id);
CREATE INDEX crm_conversations_stage ON conversations(tenant_id,crm_stage_id);
CREATE INDEX followup_unanswered ON messages(conversation_id) WHERE direction='in' AND status='received';
CREATE UNIQUE INDEX crm_conversation_workspace ON conversations(tenant_id,id);

CREATE TRIGGER crm_stage_workspace_insert BEFORE INSERT ON conversations
WHEN NEW.crm_stage_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm_stages WHERE id=NEW.crm_stage_id AND tenant_id=NEW.tenant_id)
BEGIN SELECT RAISE(ABORT,'CRM_STAGE_WORKSPACE'); END;
CREATE TRIGGER crm_stage_workspace_update BEFORE UPDATE OF crm_stage_id,tenant_id ON conversations
WHEN NEW.crm_stage_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm_stages WHERE id=NEW.crm_stage_id AND tenant_id=NEW.tenant_id)
BEGIN SELECT RAISE(ABORT,'CRM_STAGE_WORKSPACE'); END;

CREATE TABLE crm_tags (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#64748b',
  source TEXT NOT NULL CHECK(source IN ('manual','ai')),
  UNIQUE(tenant_id,name),
  UNIQUE(tenant_id,id)
);
CREATE TABLE conversation_tags (
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  applied_by TEXT NOT NULL CHECK(applied_by IN ('ai','user')),
  PRIMARY KEY(conversation_id,tag_id),
  FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY(tenant_id,tag_id) REFERENCES crm_tags(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX crm_tag_cards ON conversation_tags(tenant_id,tag_id,conversation_id);

CREATE TABLE followup_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 4),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  delay_minutes INTEGER NOT NULL CHECK(delay_minutes>=1),
  window_mode TEXT NOT NULL CHECK(window_mode IN ('within_24h','template_after_24h')),
  message_mode TEXT NOT NULL CHECK(message_mode IN ('fixed','ai_contextual','meta_template')),
  message_body TEXT,
  template_name TEXT,
  template_language TEXT,
  template_waba_id TEXT,
  template_params_json TEXT NOT NULL DEFAULT '[]',
  allowed_stage_ids_json TEXT NOT NULL DEFAULT '[]',
  active_hours_start TEXT NOT NULL,
  active_hours_end TEXT NOT NULL,
  active_days_json TEXT NOT NULL,
  UNIQUE(tenant_id,position),
  CHECK((window_mode='template_after_24h')=(message_mode='meta_template'))
);

CREATE TABLE followup_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  cycle_anchor_msg_id INTEGER NOT NULL,
  step_position INTEGER NOT NULL,
  scheduled_for INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','processing','sent','canceled','failed')),
  cancel_reason TEXT,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  sending_at INTEGER,
  stop_after_send INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  last_error TEXT,
  rendered_body TEXT,
  sent_message_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(conversation_id,cycle_anchor_msg_id,step_position),
  FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX followup_due ON followup_jobs(status,next_attempt_at,lease_until);
CREATE INDEX followup_conversation ON followup_jobs(conversation_id,status,scheduled_for);
CREATE INDEX followup_audit ON followup_jobs(tenant_id,updated_at DESC);
CREATE INDEX followup_retention ON followup_jobs(updated_at) WHERE status IN ('sent','canceled','failed');

CREATE VIEW crm_workspaces AS SELECT id FROM tenants WHERE active=1
  AND coalesce(json_extract(CASE WHEN json_valid(modules_json) THEN modules_json END,'$.crm'),1)=1;
CREATE VIEW crm_effective_stages AS
SELECT c.id AS conversation_id,s.id AS stage_id,s.kind,s.is_default_initial FROM conversations c
JOIN crm_stages s ON s.tenant_id=c.tenant_id AND (s.id=c.crm_stage_id OR (c.crm_stage_id IS NULL AND s.is_default_initial=1));

-- Include all new inbound messages, including messages the AI will not answer.
CREATE TRIGGER crm_record_inbound AFTER INSERT ON messages
WHEN NEW.direction='in' AND NEW.conversation_id IS NOT NULL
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
WHEN NEW.direction='out' AND NEW.conversation_id IS NOT NULL AND NEW.external_message_id IS NOT NULL
  AND NEW.external_message_id NOT GLOB 'human_*'
BEGIN
  UPDATE conversations SET last_outbound_at=NEW.created_at WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id;
END;

CREATE TRIGGER crm_booking_stage AFTER INSERT ON appointments
WHEN NEW.origin_conversation_id IS NOT NULL AND NEW.status<>'cancelado'
BEGIN
  UPDATE conversations SET crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.origin_conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.origin_conversation_id AND kind='open')
    AND crm_stage_id IS NOT (SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1)
    AND EXISTS (SELECT 1 FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1);
END;

CREATE TRIGGER crm_sale_stage AFTER INSERT ON conversation_conversions
BEGIN
  UPDATE conversations SET deal_value_cents=(SELECT sum(value_cents) FROM conversation_conversions
      WHERE tenant_id=NEW.tenant_id AND conversation_id=NEW.conversation_id),
    crm_stage_id=CASE WHEN (SELECT kind FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id)='open'
      THEN (SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND kind='won' ORDER BY position,id LIMIT 1) ELSE crm_stage_id END,
    stage_updated_at=CASE WHEN (SELECT kind FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id)='open'
      THEN NEW.created_at ELSE stage_updated_at END
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id);
END;

CREATE TRIGGER followup_conversation_guard AFTER UPDATE OF ai_paused,followup_paused,followup_opt_out,crm_stage_id,followup_consent_at ON conversations
BEGIN
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
    stop_after_send=1,updated_at=unixepoch('now')*1000,
    cancel_reason=CASE WHEN NEW.followup_opt_out=1 THEN 'opt_out' WHEN NEW.ai_paused=1 THEN 'ai_paused'
      WHEN NEW.followup_paused=1 THEN 'followup_paused' WHEN NEW.followup_consent_at IS NULL THEN 'consent_missing'
      ELSE 'stage_ineligible' END
  WHERE tenant_id=NEW.tenant_id AND conversation_id=NEW.id AND status IN ('pending','processing')
    AND (NEW.ai_paused=1 OR NEW.followup_paused=1 OR NEW.followup_opt_out=1 OR NEW.followup_consent_at IS NULL
      OR NOT EXISTS (SELECT 1 FROM crm_effective_stages s JOIN followup_rules r ON r.id=followup_jobs.rule_id
        WHERE s.conversation_id=NEW.id AND s.kind='open'
          AND (json_array_length(r.allowed_stage_ids_json)=0 OR s.stage_id IN (SELECT value FROM json_each(r.allowed_stage_ids_json)))));
END;

CREATE TRIGGER followup_workspace_guard AFTER UPDATE OF operational_enabled,active,modules_json,phone_number_id,waba_id ON tenants
WHEN NEW.operational_enabled<>1 OR NEW.active<>1 OR coalesce(json_extract(
  CASE WHEN json_valid(NEW.modules_json) THEN NEW.modules_json END,'$.followup'),0)<>1
  OR NEW.phone_number_id IS NOT OLD.phone_number_id OR NEW.waba_id IS NOT OLD.waba_id
BEGIN
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END, cancel_reason=CASE
    WHEN NEW.phone_number_id IS NOT OLD.phone_number_id OR NEW.waba_id IS NOT OLD.waba_id THEN 'account_changed'
    WHEN NEW.operational_enabled<>1 OR NEW.active<>1 THEN 'workspace_paused' ELSE 'module_disabled' END,
    stop_after_send=1,updated_at=unixepoch('now')*1000
  WHERE tenant_id=NEW.id AND status IN ('pending','processing');
END;

-- Assert a precondition inside a D1 batch so a conflict rolls back the whole edit.
CREATE VIEW crm_assert(ok) AS SELECT NULL WHERE 0;
CREATE TRIGGER crm_assert_edit INSTEAD OF INSERT ON crm_assert WHEN NEW.ok IS NOT 1
BEGIN SELECT RAISE(ABORT,'CRM_EDIT_CONFLICT'); END;
