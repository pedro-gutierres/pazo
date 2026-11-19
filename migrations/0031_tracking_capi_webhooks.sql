ALTER TABLE conversations ADD COLUMN attribution_source TEXT;
ALTER TABLE conversations ADD COLUMN ad_source_id TEXT;
ALTER TABLE conversations ADD COLUMN ad_headline TEXT;
ALTER TABLE conversations ADD COLUMN ad_body TEXT;
ALTER TABLE conversations ADD COLUMN ad_source_url TEXT;
ALTER TABLE conversations ADD COLUMN ctwa_clid TEXT;
ALTER TABLE conversations ADD COLUMN attribution_campaign TEXT;
ALTER TABLE conversations ADD COLUMN attributed_at TEXT;

-- The defaults mark conversations that already exist. The conversation repository
-- explicitly initializes both markers to zero when it creates a conversation.
ALTER TABLE conversations ADD COLUMN tracking_inbound_seen INTEGER NOT NULL DEFAULT 1;
ALTER TABLE conversations ADD COLUMN tracking_text_seen INTEGER NOT NULL DEFAULT 1;

CREATE TABLE conversation_attributions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK(source_type IN ('meta_ctwa','text_rule')),
  source_message_id TEXT NOT NULL,
  ad_source_id TEXT,
  ad_headline TEXT,
  ad_body TEXT,
  ad_source_url TEXT,
  ctwa_clid TEXT,
  source_label TEXT,
  campaign_label TEXT,
  raw_json TEXT,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(conversation_id,source_message_id)
);
CREATE INDEX conversation_attributions_history ON conversation_attributions(conversation_id,source_type,occurred_at);
CREATE UNIQUE INDEX conversation_attributions_click ON conversation_attributions(conversation_id,ctwa_clid)
  WHERE ctwa_clid IS NOT NULL;

CREATE TABLE workspace_tracking_configs (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  meta_capi_enabled INTEGER NOT NULL DEFAULT 0 CHECK(meta_capi_enabled IN (0,1)),
  meta_dataset_id TEXT,
  meta_access_token_enc TEXT,
  meta_page_id TEXT,
  meta_test_event_code TEXT,
  capi_events_json TEXT NOT NULL DEFAULT '{"lead_on_ad_message":true,"qualified_on_handoff":true,"schedule_on_appointment":false,"purchase_manual":true}',
  text_rules_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT tracking_capi_credentials CHECK(meta_capi_enabled=0 OR (meta_dataset_id IS NOT NULL AND meta_access_token_enc IS NOT NULL))
);

CREATE TABLE workspace_webhooks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret_enc TEXT,
  events_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX workspace_webhooks_tenant ON workspace_webhooks(tenant_id);
CREATE TRIGGER workspace_webhooks_limit BEFORE INSERT ON workspace_webhooks
WHEN (SELECT count(*) FROM workspace_webhooks WHERE tenant_id=NEW.tenant_id)>=5
BEGIN
  SELECT RAISE(ABORT,'WORKSPACE_WEBHOOK_LIMIT');
END;

CREATE TABLE integration_deliveries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('meta_capi','webhook')),
  target_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_id TEXT NOT NULL,
  conversation_id TEXT,
  payload_json TEXT NOT NULL,
  is_test INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  error_code TEXT,
  response_excerpt TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  UNIQUE(tenant_id,kind,target_id,event_id)
);
CREATE INDEX integration_deliveries_due ON integration_deliveries(status,next_attempt_at);
CREATE INDEX integration_deliveries_history ON integration_deliveries(tenant_id,created_at DESC,id DESC);
CREATE INDEX integration_deliveries_target ON integration_deliveries(tenant_id,kind,target_id,status);
CREATE INDEX integration_deliveries_retention ON integration_deliveries(completed_at) WHERE status IN ('sent','failed');

CREATE TABLE conversation_conversions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  value_cents INTEGER NOT NULL CHECK(value_cents>0),
  notes TEXT NOT NULL,
  idempotency_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id,conversation_id,idempotency_key)
);
CREATE INDEX conversation_conversions_recent ON conversation_conversions(tenant_id,conversation_id,created_at DESC,id DESC);

CREATE VIEW tracking_workspaces AS
SELECT id,waba_id FROM tenants
WHERE active=1 AND coalesce(json_extract(CASE WHEN json_valid(modules_json) THEN modules_json END,'$.tracking'),1)=1;

-- The view dispatches inside the caller's transaction. Business records own the
-- event identity. The delivery log can therefore expire independently.
CREATE VIEW tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json,capi_event,capi_flag,requires_click)
AS SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE 0;

CREATE TRIGGER tracking_route_event INSTEAD OF INSERT ON tracking_events
BEGIN
  INSERT OR IGNORE INTO integration_deliveries(id,tenant_id,kind,target_id,event_name,event_id,conversation_id,payload_json)
  SELECT lower(hex(randomblob(16))),w.tenant_id,'webhook',w.id,NEW.webhook_event,'pazo_evt_'||NEW.event_key,NEW.conversation_id,
    json_patch(json_object('event',NEW.webhook_event,'event_id','pazo_evt_'||NEW.event_key,'occurred_at',NEW.occurred_at,
      'workspace_id',w.tenant_id),
      json_object('conversation_id',NEW.conversation_id,'data',json_patch(coalesce(NEW.data_json,'{}'),
        CASE WHEN c.id IS NULL THEN '{}' ELSE json_object('channel',c.channel,
          'attribution',json_object('source',c.attribution_source,'campaign_label',c.attribution_campaign,'ad_source_id',c.ad_source_id,
            'source_label',(SELECT a.source_label FROM conversation_attributions a WHERE a.conversation_id=c.id
              AND a.source_type=c.attribution_source AND a.occurred_at=c.attributed_at ORDER BY a.created_at DESC,a.id DESC LIMIT 1))) END)))
  FROM workspace_webhooks w JOIN tracking_workspaces t ON t.id=w.tenant_id
  LEFT JOIN conversations c ON c.id=NEW.conversation_id AND c.tenant_id=t.id
  WHERE w.tenant_id=NEW.tenant_id AND w.active=1
    AND EXISTS (SELECT 1 FROM json_each(w.events_json) WHERE value=NEW.webhook_event);

  INSERT OR IGNORE INTO integration_deliveries(id,tenant_id,kind,target_id,event_name,event_id,conversation_id,payload_json)
  SELECT lower(hex(randomblob(16))),t.id,'meta_capi',cfg.meta_dataset_id,NEW.capi_event,'pazo_evt_'||NEW.event_key,c.id,
    json_object('eventTime',unixepoch(NEW.occurred_at),'clickId',c.ctwa_clid,'clickTime',unixepoch(c.attributed_at),
      'wabaId',t.waba_id,'valueCents',json_extract(NEW.data_json,'$.value_cents'))
  FROM workspace_tracking_configs cfg JOIN tracking_workspaces t ON t.id=cfg.tenant_id
  JOIN conversations c ON c.id=NEW.conversation_id AND c.tenant_id=t.id AND c.channel='whatsapp'
  WHERE t.id=NEW.tenant_id AND NEW.capi_event IS NOT NULL AND cfg.meta_capi_enabled=1
    AND cfg.meta_dataset_id IS NOT NULL AND cfg.meta_access_token_enc IS NOT NULL AND nullif(trim(t.waba_id),'') IS NOT NULL
    AND json_extract(cfg.capi_events_json,'$.'||NEW.capi_flag)=1
    AND (c.ctwa_clid IS NOT NULL OR (coalesce(NEW.requires_click,0)=0 AND cfg.meta_page_id IS NOT NULL
      AND length(c.external_contact_id) BETWEEN 8 AND 15 AND c.external_contact_id NOT GLOB '*[^0-9]*'));
END;

CREATE VIEW tracking_inbound(id,tenant_id,conversation_id,message_id,occurred_at,is_text,referral_json,rule_json,rules_version)
AS SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE 0;

CREATE TRIGGER tracking_capture_inbound INSTEAD OF INSERT ON tracking_inbound
BEGIN
  SELECT CASE WHEN NEW.is_text=1 AND NEW.referral_json IS NULL AND EXISTS (
    SELECT 1 FROM conversations c JOIN tracking_workspaces t ON t.id=c.tenant_id
    LEFT JOIN workspace_tracking_configs cfg ON cfg.tenant_id=t.id
    WHERE c.id=NEW.conversation_id AND c.tracking_text_seen=0 AND c.ctwa_clid IS NULL
      AND coalesce(cfg.text_rules_json,'[]') IS NOT NEW.rules_version
  ) THEN RAISE(ABORT,'TRACKING_RULES_CHANGED') END;

  INSERT OR IGNORE INTO conversation_attributions(id,tenant_id,conversation_id,source_type,source_message_id,
    ad_source_id,ad_headline,ad_body,ad_source_url,ctwa_clid,source_label,campaign_label,raw_json,occurred_at)
  SELECT NEW.id,t.id,c.id,CASE WHEN NEW.referral_json IS NULL THEN 'text_rule' ELSE 'meta_ctwa' END,NEW.message_id,
    json_extract(NEW.referral_json,'$.source_id'),json_extract(NEW.referral_json,'$.headline'),
    json_extract(NEW.referral_json,'$.body'),json_extract(NEW.referral_json,'$.source_url'),json_extract(NEW.referral_json,'$.ctwa_clid'),
    json_extract(NEW.rule_json,'$.sourceLabel'),json_extract(NEW.rule_json,'$.campaignLabel'),NEW.referral_json,NEW.occurred_at
  FROM conversations c JOIN tracking_workspaces t ON t.id=c.tenant_id
  WHERE c.id=NEW.conversation_id AND t.id=NEW.tenant_id
    AND (NEW.referral_json IS NOT NULL OR (NEW.is_text=1 AND NEW.rule_json IS NOT NULL AND c.tracking_text_seen=0 AND c.ctwa_clid IS NULL));

  UPDATE conversations SET
    (attribution_source,ad_source_id,ad_headline,ad_body,ad_source_url,ctwa_clid,attribution_campaign,attributed_at)=
      (SELECT a.source_type,a.ad_source_id,a.ad_headline,a.ad_body,a.ad_source_url,a.ctwa_clid,a.campaign_label,a.occurred_at
       FROM conversation_attributions a WHERE a.id=NEW.id)
  WHERE id=NEW.conversation_id AND EXISTS (
    SELECT 1 FROM conversation_attributions a WHERE a.id=NEW.id AND (
      (a.ctwa_clid IS NOT NULL AND (conversations.ctwa_clid IS NULL OR a.occurred_at>=conversations.attributed_at))
      OR (conversations.ctwa_clid IS NULL AND (attribution_source IS NOT 'meta_ctwa' OR a.occurred_at>=conversations.attributed_at))
    )
  );

  UPDATE conversations SET attribution_source='organic',attributed_at=NEW.occurred_at
  WHERE id=NEW.conversation_id AND tracking_inbound_seen=0 AND attribution_source IS NULL
    AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=NEW.tenant_id);

  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event)
  SELECT c.tenant_id,c.id,'lead:'||c.id||CASE WHEN c.tracking_inbound_seen=0 THEN ':inbound' ELSE ':referral' END,
    NEW.occurred_at,'lead.created'
  FROM conversations c WHERE c.id=NEW.conversation_id AND (c.tracking_inbound_seen=0 OR (
    EXISTS (SELECT 1 FROM conversation_attributions WHERE id=NEW.id AND source_type='meta_ctwa')
    AND NOT EXISTS (SELECT 1 FROM conversation_attributions WHERE conversation_id=c.id AND source_type='meta_ctwa' AND id<>NEW.id)
  ));

  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,capi_event,capi_flag,requires_click)
  SELECT a.tenant_id,a.conversation_id,'lead:'||a.conversation_id||':ctwa',NEW.occurred_at,'LeadSubmitted','lead_on_ad_message',1
  FROM conversation_attributions a WHERE a.id=NEW.id AND a.ctwa_clid IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM conversation_attributions WHERE conversation_id=a.conversation_id AND ctwa_clid IS NOT NULL AND id<>a.id);

  UPDATE conversations SET tracking_inbound_seen=1,tracking_text_seen=CASE WHEN NEW.is_text=1 THEN 1 ELSE tracking_text_seen END
  WHERE id=NEW.conversation_id AND (tracking_inbound_seen=0 OR (NEW.is_text=1 AND tracking_text_seen=0));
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
  WHERE NEW.status='confirmado';
END;

CREATE TRIGGER tracking_appointment_confirmed AFTER UPDATE OF confirmed_at ON appointments
WHEN OLD.confirmed_at IS NULL AND OLD.status<>'confirmado' AND NEW.confirmed_at IS NOT NULL AND NEW.status='confirmado'
BEGIN
  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json)
  VALUES(NEW.tenant_id,NEW.origin_conversation_id,'appointment:'||NEW.id||':confirmed',
    strftime('%Y-%m-%dT%H:%M:%SZ',NEW.confirmed_at),'appointment.confirmed',
    json_object('appointment_id',NEW.id,'scheduled_at',NEW.scheduled_at,'status',NEW.status));
END;

CREATE TRIGGER tracking_conversion_recorded AFTER INSERT ON conversation_conversions
BEGIN
  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json,capi_event,capi_flag)
  VALUES(NEW.tenant_id,NEW.conversation_id,'conversion:'||NEW.id,strftime('%Y-%m-%dT%H:%M:%SZ',NEW.created_at),
    'conversion.recorded',json_object('conversion_id',NEW.id,'value',NEW.value_cents/100.0,'currency','BRL','value_cents',NEW.value_cents),
    'Purchase','purchase_manual');
END;

CREATE TRIGGER tracking_workspace_disabled AFTER UPDATE OF modules_json,active ON tenants
WHEN NOT EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=NEW.id)
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='WORKSPACE_DISABLED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=NEW.id AND status='pending';
END;

CREATE TRIGGER tracking_capi_destination_changed AFTER UPDATE OF meta_capi_enabled,meta_dataset_id ON workspace_tracking_configs
WHEN (OLD.meta_capi_enabled=1 AND NEW.meta_capi_enabled=0) OR OLD.meta_dataset_id IS NOT NEW.meta_dataset_id
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='DESTINATION_CHANGED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=NEW.tenant_id AND kind='meta_capi' AND target_id=OLD.meta_dataset_id AND status='pending';
END;

CREATE TRIGGER tracking_webhook_destination_changed AFTER UPDATE OF url,active ON workspace_webhooks
WHEN OLD.url<>NEW.url OR (OLD.active=1 AND NEW.active=0)
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='DESTINATION_CHANGED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=NEW.tenant_id AND kind='webhook' AND target_id=NEW.id AND status='pending';
END;

CREATE TRIGGER tracking_webhook_removed AFTER DELETE ON workspace_webhooks
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='DESTINATION_REMOVED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=OLD.tenant_id AND kind='webhook' AND target_id=OLD.id AND status='pending';
END;
