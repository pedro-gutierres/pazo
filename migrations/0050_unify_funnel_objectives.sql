-- Unifica schedule_paid e schedule_free em schedule_service e remove chaves legadas dos funis e do catálogo.
CREATE TABLE funnels_v2 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  objective_type TEXT NOT NULL CHECK(objective_type IN (
    'schedule_service','qualify_handoff','sell_link','support_triage'
  )),
  steps_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(steps_json) AND json_type(steps_json)='object'),
  behavior_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(behavior_json) AND json_type(behavior_json)='object'),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO funnels_v2 (id, tenant_id, name, objective_type, steps_json, behavior_json, active, created_at, updated_at)
SELECT
  id,
  tenant_id,
  name,
  CASE WHEN objective_type IN ('schedule_paid', 'schedule_free') THEN 'schedule_service' ELSE objective_type END,
  CASE
    WHEN objective_type IN ('schedule_paid', 'schedule_free') THEN json_remove(
      steps_json,
      '$.price', '$.charge_timing', '$.payment_methods', '$.invite_text'
    )
    WHEN objective_type = 'qualify_handoff' THEN json_remove(steps_json, '$.handoff_rules', '$.duration')
    ELSE steps_json
  END,
  behavior_json,
  active,
  created_at,
  updated_at
FROM funnels;

DROP TABLE funnels;
ALTER TABLE funnels_v2 RENAME TO funnels;
CREATE INDEX funnels_tenant ON funnels(tenant_id, active);

UPDATE tenants
SET bot_config = json_remove(bot_config, '$.procedures', '$.custom_procedures')
WHERE json_valid(bot_config)
  AND (json_type(bot_config, '$.procedures') IS NOT NULL OR json_type(bot_config, '$.custom_procedures') IS NOT NULL);
