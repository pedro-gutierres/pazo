CREATE TABLE funnels (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  objective_type TEXT NOT NULL CHECK(objective_type IN (
    'schedule_paid','schedule_free','qualify_handoff','sell_link','support_triage'
  )),
  steps_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(steps_json) AND json_type(steps_json)='object'),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX funnels_tenant ON funnels(tenant_id, active);

ALTER TABLE appointments ADD COLUMN appointment_type TEXT NOT NULL DEFAULT 'service'
  CHECK(appointment_type IN ('service','closer_meeting'));

ALTER TABLE appointments ADD COLUMN ai_funnel_revision TEXT;

UPDATE tenants SET bot_config=json_remove(bot_config,
  '$.qualification_questions','$.objections','$.faq_items',
  '$.channels.whatsapp.objective','$.channels.whatsapp.conversion_url',
  '$.channels.whatsapp.conversion_guidance','$.channels.whatsapp.handoff_rules',
  '$.channels.instagram.objective','$.channels.instagram.conversion_url',
  '$.channels.instagram.conversion_guidance','$.channels.instagram.handoff_rules'),
  whatsapp_ai_version=whatsapp_ai_version+whatsapp_ai_enabled, whatsapp_ai_enabled=0
WHERE json_valid(bot_config);

UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
WHERE channel='instagram' AND ai_enabled=1;
