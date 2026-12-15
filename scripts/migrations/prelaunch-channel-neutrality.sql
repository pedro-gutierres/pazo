-- Neutralidade de canais para o schema anterior à Etapa 1.
-- Os delimitadores abaixo abrem a transação do ensaio em SQLite. O Wrangler local os retira para usar D1.batch.
BEGIN TRANSACTION;
PRAGMA defer_foreign_keys = ON;

-- As cópias auxiliares existem somente durante esta transação.
-- Adiar a verificação das chaves estrangeiras ainda executa as cascatas ao remover a tabela pai.

CREATE TABLE _channel_migration_messages AS SELECT * FROM messages;

CREATE TABLE _channel_migration_appointments AS SELECT * FROM appointments;

CREATE TABLE _channel_migration_message_attachments AS SELECT * FROM message_attachments;

CREATE TABLE _channel_migration_attendance_qualification_evidence AS SELECT * FROM attendance_qualification_evidence;

CREATE TABLE _channel_migration_quote_media AS SELECT * FROM quote_media;

CREATE TABLE _channel_migration_agenda_returns AS SELECT * FROM agenda_returns;

CREATE TABLE _channel_migration_sequences AS
SELECT name, seq FROM sqlite_sequence WHERE name IN ('messages', 'appointments', 'agenda_returns');

-- Suspenda os gatilhos das tabelas reconstruídas, da evidência restaurada e os que referenciam os nomes antigos.

DROP TRIGGER crm_record_inbound;

DROP TRIGGER crm_reopen_lost_on_inbound;

DROP TRIGGER crm_record_outbound;

DROP TRIGGER whatsapp_cancel_reply_on_business_app_echo;

DROP TRIGGER channel_cancel_paused_replies;

DROP TRIGGER whatsapp_health_alert;

DROP TRIGGER appointment_insert_guard;

DROP TRIGGER appointment_professional_required_on_insert;

DROP TRIGGER appointment_professional_required_on_update;

DROP TRIGGER appointment_update_guard;

DROP TRIGGER appointment_calendar_change_on_insert;

DROP TRIGGER appointment_calendar_change_on_update;

DROP TRIGGER appointment_calendar_change_on_delete;

DROP TRIGGER crm_booking_stage;

DROP TRIGGER tracking_appointment_confirmed;

DROP TRIGGER tracking_appointment_created;

DROP TRIGGER crm_qualifying_stage;

DROP TRIGGER attendance_claude_alert;

CREATE TABLE operational_alerts (
  id TEXT PRIMARY KEY,
  channel_account_id INTEGER,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  workspace_name TEXT NOT NULL,
  workspace_slug TEXT NOT NULL,
  owner_slug TEXT NOT NULL,
  incident_at TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()*1000),
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  finished_at INTEGER,
  channel TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('channel_health','attendance_claude')),
  FOREIGN KEY(tenant_id,channel_account_id) REFERENCES channel_accounts(tenant_id,id)
);

INSERT INTO operational_alerts (
  id, channel_account_id, tenant_id, recipient, workspace_name, workspace_slug, owner_slug,
  incident_at, created_at, next_attempt_at, lease_until, attempts, finished_at, channel, kind
)
SELECT
  source.id, source.channel_account_id, source.tenant_id, source.recipient, source.workspace_name,
  source.workspace_slug, source.owner_slug, source.incident_at, source.created_at,
  source.next_attempt_at, source.lease_until, source.attempts, source.finished_at,
  CASE source.kind WHEN 'whatsapp' THEN 'whatsapp' END,
  CASE source.kind WHEN 'whatsapp' THEN 'channel_health' ELSE source.kind END
FROM whatsapp_health_alerts AS source;

DROP TABLE whatsapp_health_alerts;

CREATE TABLE channel_reply_runs (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  trigger_message_id INTEGER NOT NULL,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  terminal INTEGER NOT NULL DEFAULT 0,
  reply_epoch INTEGER NOT NULL,
  delivery_json TEXT,
  confirmed_parts INTEGER NOT NULL DEFAULT 0,
  sending_part INTEGER,
  updated_at INTEGER NOT NULL, last_confirmed_at INTEGER,
  PRIMARY KEY (conversation_id, trigger_message_id)
);

INSERT INTO channel_reply_runs (
  conversation_id, trigger_message_id, lease_token, lease_until, terminal, reply_epoch,
  delivery_json, confirmed_parts, sending_part, updated_at, last_confirmed_at
)
SELECT
  source.conversation_id, source.trigger_message_id, source.lease_token, source.lease_until,
  source.terminal, source.reply_epoch, source.delivery_json, source.confirmed_parts,
  source.sending_part, source.updated_at, source.last_confirmed_at
FROM whatsapp_reply_runs AS source;

DROP TABLE whatsapp_reply_runs;

DROP TABLE messages;

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  channel TEXT NOT NULL,
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  conversation_id TEXT REFERENCES conversations(id),
  external_contact_id TEXT,
  contact_name TEXT,
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  external_message_id TEXT,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'received',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  media_key TEXT,
  media_mime TEXT,
  media_type TEXT
, media_prepared INTEGER NOT NULL DEFAULT 1, media_lease_until INTEGER, media_lease_token TEXT, provider_received_at TEXT, followup_stop_requested INTEGER NOT NULL DEFAULT 0, message_origin TEXT NOT NULL DEFAULT 'live' CHECK (message_origin IN ('live','history','business_app')), reply_to_external_id TEXT,
  audio_unavailable INTEGER NOT NULL DEFAULT 0 CHECK (audio_unavailable IN (0,1)),
  inbound_image_count INTEGER NOT NULL DEFAULT 0 CHECK (inbound_image_count >= 0),
  ingested_at INTEGER NOT NULL DEFAULT 0,
  typing_requested INTEGER NOT NULL DEFAULT 0);

CREATE UNIQUE INDEX idx_messages_account_external ON messages(channel_account_id,external_message_id) WHERE external_message_id IS NOT NULL;

-- Se IDs antigos e externos colidirem na mesma conta, a transação inteira é revertida.

INSERT OR ROLLBACK INTO messages (
  id, tenant_id, channel, channel_account_id, conversation_id, external_contact_id, contact_name,
  direction, external_message_id, body, status, created_at, media_key, media_mime, media_type,
  media_prepared, media_lease_until, media_lease_token, provider_received_at,
  followup_stop_requested, message_origin, reply_to_external_id, audio_unavailable,
  inbound_image_count, ingested_at, typing_requested
)
SELECT
  source.id, source.tenant_id, source.channel, source.channel_account_id, source.conversation_id,
  source.external_contact_id, source.contact_name, source.direction,
  COALESCE(source.external_message_id, source.wa_message_id), source.body, source.status,
  source.created_at, source.media_key, source.media_mime, source.media_type, source.media_prepared,
  source.media_lease_until, source.media_lease_token, source.provider_received_at,
  source.followup_stop_requested, source.wa_origin, source.wa_reply_to_id, source.audio_unavailable,
  source.inbound_image_count, source.ingested_at, source.typing_requested
FROM _channel_migration_messages AS source;

DROP TABLE appointments;

CREATE TABLE appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  contact_phone TEXT,
  contact_name TEXT NOT NULL,
  service_name TEXT,
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('awaiting_payment','scheduled','confirmed','completed','no_show','canceled')),
  cancel_reason TEXT CHECK(cancel_reason IS NULL OR cancel_reason IN ('payment_expired')),
  notes TEXT,
  duration TEXT DEFAULT '30 min',
  confirmed_at TEXT,
  confirmed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  professional_id INTEGER REFERENCES business_people(id),
  professional_name TEXT,
  ends_at TEXT,
  created_by_name TEXT,
  origin_conversation_id TEXT REFERENCES conversations(id),
  manual_channel_account_id INTEGER,
  confirmation_claim TEXT,
  checkin_claim TEXT,
  reminder_claim TEXT,
  origin_channel TEXT
, ai_reply_key TEXT, ai_confirmation_key TEXT, ai_rule_revision TEXT, service_id TEXT, payment_status TEXT CHECK(payment_status IN ('pending','deposit_paid','paid')),
  FOREIGN KEY(tenant_id,manual_channel_account_id) REFERENCES channel_accounts(tenant_id,id),
  CHECK(manual_channel_account_id IS NULL OR (origin_conversation_id IS NULL AND origin_channel IS NOT NULL)));

-- A conversa ou a conta selecionada preserva a origem, inclusive para contas desconectadas.
-- Preserve o envio antigo pelo único WhatsApp conectado quando o telefone estiver apto.
-- A limpeza de pontuação acompanha appointmentContactPhone.
WITH manual_phones AS (
  SELECT id, tenant_id,
    trim(replace(replace(replace(replace(replace(contact_phone, '(', ''), ')', ''), '.', ''), ' ', ''), '-', ''),
      char(9, 10, 11, 12, 13, 32)) AS phone
  FROM _channel_migration_appointments
  WHERE origin_conversation_id IS NULL AND manual_channel_account_id IS NULL AND origin_channel = 'whatsapp'
), manual_digits AS (
  SELECT id, tenant_id, CASE WHEN substr(phone, 1, 1) = '+' THEN substr(phone, 2) ELSE phone END AS digits
  FROM manual_phones
), unique_whatsapp AS (
  SELECT tenant_id, min(account_id) AS account_id FROM whatsapp_accounts
  GROUP BY tenant_id HAVING count(*) = 1
), legacy_destinations AS (
  SELECT manual_digits.id, unique_whatsapp.account_id
  FROM manual_digits JOIN unique_whatsapp USING (tenant_id)
  WHERE length(digits) BETWEEN 1 AND 15 AND digits NOT GLOB '*[^0-9]*'
)
INSERT INTO appointments (
  id, tenant_id, contact_id, contact_phone, contact_name, service_name, scheduled_at, status,
  cancel_reason, notes, duration, confirmed_at, confirmed_by, created_at, professional_id,
  professional_name, ends_at, created_by_name, origin_conversation_id, manual_channel_account_id,
  confirmation_claim, checkin_claim, reminder_claim, origin_channel, ai_reply_key,
  ai_confirmation_key, ai_rule_revision, service_id, payment_status
)
SELECT
  source.id, source.tenant_id, source.contact_id, source.contact_phone, source.contact_name,
  source.service_name, source.scheduled_at, source.status, source.cancel_reason, source.notes,
  source.duration, source.confirmed_at, source.confirmed_by, source.created_at,
  source.professional_id, source.professional_name, source.ends_at, source.created_by_name,
  source.origin_conversation_id, COALESCE(source.manual_channel_account_id, legacy.account_id),
  source.confirmation_claim, source.checkin_claim, source.reminder_claim,
  CASE
    WHEN source.origin_conversation_id IS NOT NULL THEN c.channel
    WHEN legacy.account_id IS NOT NULL THEN 'whatsapp'
    ELSE a.channel
  END,
  source.ai_reply_key, source.ai_confirmation_key, source.ai_rule_revision, source.service_id,
  source.payment_status
FROM _channel_migration_appointments AS source
LEFT JOIN conversations AS c ON c.id = source.origin_conversation_id AND c.tenant_id = source.tenant_id
LEFT JOIN channel_accounts AS a ON a.id = source.manual_channel_account_id AND a.tenant_id = source.tenant_id
LEFT JOIN legacy_destinations AS legacy ON legacy.id = source.id;

INSERT INTO message_attachments SELECT * FROM _channel_migration_message_attachments;

INSERT INTO attendance_qualification_evidence SELECT * FROM _channel_migration_attendance_qualification_evidence;

INSERT INTO quote_media SELECT * FROM _channel_migration_quote_media;

INSERT INTO agenda_returns SELECT * FROM _channel_migration_agenda_returns;

DELETE FROM sqlite_sequence WHERE name IN ('messages', 'appointments', 'agenda_returns');
INSERT INTO sqlite_sequence(name, seq) SELECT name, seq FROM _channel_migration_sequences;

DROP TABLE _channel_migration_messages;

DROP TABLE _channel_migration_appointments;

DROP TABLE _channel_migration_message_attachments;

DROP TABLE _channel_migration_attendance_qualification_evidence;

DROP TABLE _channel_migration_quote_media;

DROP TABLE _channel_migration_agenda_returns;

DROP TABLE _channel_migration_sequences;

CREATE INDEX idx_appointments_contact_id ON appointments(tenant_id, contact_id) WHERE contact_id IS NOT NULL;

CREATE INDEX followup_unanswered ON messages(conversation_id) WHERE direction='in' AND status='received';

CREATE INDEX idx_instagram_recent_inbound ON messages(tenant_id, conversation_id, provider_received_at DESC)
  WHERE channel='instagram' AND direction='in' AND provider_received_at IS NOT NULL;

CREATE INDEX idx_messages_channel_conversation ON messages(tenant_id,channel,conversation_id,id);

CREATE INDEX idx_messages_tenant_id ON messages(tenant_id,id);

CREATE INDEX operational_alerts_due ON operational_alerts(next_attempt_at,lease_until) WHERE finished_at IS NULL;

CREATE INDEX idx_messages_conversation_order ON messages(conversation_id,julianday(created_at),id);

CREATE INDEX idx_messages_business_app_echoes ON messages(conversation_id,created_at)
  WHERE message_origin='business_app' AND direction='out';

CREATE INDEX overview_appointments_confirmed ON appointments(tenant_id,confirmed_at) WHERE confirmed_at IS NOT NULL;

CREATE INDEX overview_appointments_created ON appointments(tenant_id,created_at);

CREATE UNIQUE INDEX appointments_ai_confirmation_key ON appointments(tenant_id, ai_confirmation_key)
WHERE ai_confirmation_key IS NOT NULL;

CREATE UNIQUE INDEX appointments_ai_reply_key ON appointments(tenant_id, ai_reply_key)
WHERE ai_reply_key IS NOT NULL;

CREATE INDEX idx_appointments_origin ON appointments(tenant_id,origin_conversation_id);

CREATE INDEX idx_appointments_tenant ON appointments(tenant_id,scheduled_at);

CREATE TRIGGER crm_record_inbound AFTER INSERT ON messages
WHEN NEW.message_origin<>'history' AND NEW.direction='in' AND NEW.conversation_id IS NOT NULL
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

CREATE TRIGGER crm_reopen_lost_on_inbound AFTER INSERT ON messages
WHEN NEW.message_origin<>'history' AND NEW.direction='in' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL,
    crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_default_initial=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND kind='lost')
    AND julianday(coalesce(NEW.provider_received_at,NEW.created_at))>=julianday(coalesce(stage_updated_at,''));
END;

CREATE TRIGGER crm_record_outbound AFTER INSERT ON messages
WHEN NEW.message_origin<>'history' AND NEW.direction='out' AND NEW.conversation_id IS NOT NULL AND NEW.external_message_id IS NOT NULL
  AND NEW.external_message_id NOT GLOB 'human_*'
BEGIN
  UPDATE conversations SET last_outbound_at=NEW.created_at WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND (last_outbound_at IS NULL OR julianday(NEW.created_at)>=julianday(last_outbound_at));
END;

CREATE TRIGGER channel_cancel_reply_on_business_app_echo AFTER INSERT ON messages
WHEN NEW.message_origin='business_app' AND NEW.direction='out' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE plan_usage SET status='released'
  WHERE tenant_id=NEW.tenant_id AND status='reserved' AND EXISTS (
    SELECT 1 FROM channel_reply_runs r JOIN messages m ON m.id=r.trigger_message_id
    WHERE r.conversation_id=NEW.conversation_id AND r.terminal=0 AND r.sending_part IS NULL
      AND m.conversation_id=NEW.conversation_id AND m.tenant_id=NEW.tenant_id
      AND m.channel_account_id=NEW.channel_account_id AND m.channel=NEW.channel AND m.direction='in' AND m.status='received'
      AND (m.external_message_id=NEW.reply_to_external_id OR (NEW.reply_to_external_id IS NULL
        AND julianday(m.provider_received_at)<julianday(NEW.created_at)))
      AND (request_id='reply:'||r.conversation_id||':'||r.trigger_message_id
        OR (metric='images' AND instr(request_id,'reply:'||r.conversation_id||':'||r.trigger_message_id||':image:')=1))
  );
  UPDATE channel_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,
    delivery_json=CASE WHEN confirmed_parts>0 AND json_type(delivery_json,'$.meetingOffer')='object'
      THEN json_object('meetingOffer',json_extract(delivery_json,'$.meetingOffer')) END,
    updated_at=unixepoch()*1000
  WHERE conversation_id=NEW.conversation_id AND terminal=0 AND sending_part IS NULL
    AND trigger_message_id IN (
      SELECT id FROM messages WHERE conversation_id=NEW.conversation_id AND tenant_id=NEW.tenant_id
        AND channel_account_id=NEW.channel_account_id AND channel=NEW.channel AND direction='in' AND status='received'
        AND (external_message_id=NEW.reply_to_external_id OR (NEW.reply_to_external_id IS NULL
          AND julianday(provider_received_at)<julianday(NEW.created_at))));
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id AND channel_account_id=NEW.channel_account_id AND channel=NEW.channel AND reply_scheduled_for IS NOT NULL
    AND EXISTS (SELECT 1 FROM messages m WHERE m.id=last_inbound_msg_id AND m.status='received'
      AND (m.external_message_id=NEW.reply_to_external_id OR (NEW.reply_to_external_id IS NULL
        AND julianday(m.provider_received_at)<julianday(NEW.created_at))));
  UPDATE messages SET status='answered'
  WHERE conversation_id=NEW.conversation_id AND tenant_id=NEW.tenant_id AND channel_account_id=NEW.channel_account_id AND channel=NEW.channel AND direction='in' AND status='received'
    AND (external_message_id=NEW.reply_to_external_id OR (NEW.reply_to_external_id IS NULL
      AND julianday(provider_received_at)<julianday(NEW.created_at)));
END;

CREATE TRIGGER channel_cancel_paused_replies AFTER UPDATE OF status,ai_enabled ON channel_accounts
WHEN (OLD.ai_enabled=1 AND NEW.ai_enabled=0)
  OR (OLD.ai_enabled=0 AND OLD.status='connected' AND NEW.status<>'connected') BEGIN
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
    WHERE channel_account_id=OLD.id AND reply_scheduled_for IS NOT NULL;
  UPDATE messages SET status='answered'
    WHERE direction='in' AND status='received'
      AND conversation_id IN (SELECT id FROM conversations WHERE channel_account_id=OLD.id);
  UPDATE plan_usage SET status='released'
    WHERE tenant_id=OLD.tenant_id AND status='reserved' AND EXISTS (
      SELECT 1
      FROM channel_reply_runs r JOIN conversations c ON c.id=r.conversation_id
      WHERE c.channel_account_id=OLD.id AND r.terminal=0 AND r.sending_part IS NULL
        AND (request_id='reply:'||r.conversation_id||':'||r.trigger_message_id
          OR (metric='images' AND instr(request_id,'reply:'||r.conversation_id||':'||r.trigger_message_id||':image:')=1))
    );
  UPDATE channel_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,delivery_json=NULL
    WHERE terminal=0 AND sending_part IS NULL AND conversation_id IN (
      SELECT id FROM conversations WHERE channel_account_id=OLD.id);
END;

CREATE TRIGGER channel_health_alert AFTER UPDATE OF health_status ON channel_accounts
WHEN OLD.health_status<>'disconnected' AND NEW.health_status='disconnected' AND NEW.status='connected'
BEGIN
  INSERT INTO operational_alerts(id,tenant_id,channel_account_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,channel,kind)
  SELECT lower(hex(randomblob(16))),t.id,NEW.id,u.email,t.name,coalesce(t.slug,t.id),coalesce(u.slug,''),
    coalesce(NEW.health_updated_at,datetime('now')),NEW.channel,'channel_health'
  FROM tenants t JOIN users u ON u.id=t.owner_user_id AND u.active=1 WHERE t.id=NEW.tenant_id AND t.active=1;
END;

CREATE TRIGGER appointment_insert_guard BEFORE INSERT ON appointments
WHEN NEW.status!='canceled' BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND status!='canceled'
    AND professional_id=NEW.professional_id
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;

CREATE TRIGGER appointment_professional_required_on_insert BEFORE INSERT ON appointments
WHEN NOT EXISTS (
  SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id
) BEGIN
  SELECT RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED');
END;

CREATE TRIGGER appointment_professional_required_on_update BEFORE UPDATE OF professional_id ON appointments
WHEN NOT EXISTS (
  SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id
) BEGIN
  SELECT RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED');
END;

CREATE TRIGGER appointment_update_guard BEFORE UPDATE ON appointments
WHEN NEW.status!='canceled' AND (NEW.scheduled_at IS NOT OLD.scheduled_at OR NEW.ends_at IS NOT OLD.ends_at
  OR NEW.professional_id IS NOT OLD.professional_id OR OLD.status='canceled') BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND id!=NEW.id AND status!='canceled'
    AND professional_id=NEW.professional_id
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;

CREATE TRIGGER appointment_calendar_change_on_insert AFTER INSERT ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=NEW.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(NEW.tenant_id,NEW.id);
END;

CREATE TRIGGER appointment_calendar_change_on_update AFTER UPDATE OF scheduled_at,ends_at,duration,status,professional_id,professional_name,service_name,contact_name ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=NEW.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(NEW.tenant_id,NEW.id);
END;

CREATE TRIGGER appointment_calendar_change_on_delete AFTER DELETE ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=OLD.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(OLD.tenant_id,OLD.id);
END;

CREATE TRIGGER crm_booking_stage AFTER INSERT ON appointments
WHEN NEW.origin_conversation_id IS NOT NULL AND NEW.status<>'canceled'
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

CREATE TRIGGER tracking_appointment_confirmed AFTER UPDATE OF confirmed_at ON appointments
WHEN OLD.confirmed_at IS NULL AND OLD.status<>'confirmed' AND NEW.confirmed_at IS NOT NULL AND NEW.status='confirmed'
BEGIN
  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json)
  VALUES(NEW.tenant_id,NEW.origin_conversation_id,'appointment:'||NEW.id||':confirmed',
    strftime('%Y-%m-%dT%H:%M:%SZ',NEW.confirmed_at),'appointment.confirmed',
    json_object('appointment_id',NEW.id,'scheduled_at',NEW.scheduled_at,'status',NEW.status));
END;

CREATE TRIGGER tracking_appointment_created AFTER INSERT ON appointments
BEGIN
  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json,capi_event,capi_flag)
  VALUES(NEW.tenant_id,NEW.origin_conversation_id,'appointment:'||NEW.id||':created',
    strftime('%Y-%m-%dT%H:%M:%SZ',NEW.created_at),'appointment.created',
    json_object('appointment_id',NEW.id,'scheduled_at',NEW.scheduled_at,'status',NEW.status),'LeadSubmitted','schedule_on_appointment');

  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json)
  SELECT NEW.tenant_id,NEW.origin_conversation_id,'appointment:'||NEW.id||':confirmed',
    strftime('%Y-%m-%dT%H:%M:%SZ',coalesce(NEW.confirmed_at,NEW.created_at)),'appointment.confirmed',
    json_object('appointment_id',NEW.id,'scheduled_at',NEW.scheduled_at,'status',NEW.status)
  WHERE NEW.status='confirmed';
END;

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

CREATE TRIGGER attendance_claude_alert AFTER UPDATE OF incident_id ON attendance_claude_circuits
WHEN NEW.incident_id IS NOT NULL AND OLD.incident_id IS NULL
BEGIN
  INSERT INTO operational_alerts(id,tenant_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,kind)
  SELECT NEW.incident_id,t.id,u.email,t.name,coalesce(t.slug,t.id),coalesce(u.slug,''),datetime('now'),'attendance_claude'
  FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=NEW.tenant_id AND t.active=1 AND u.active=1;
END;

COMMIT;
