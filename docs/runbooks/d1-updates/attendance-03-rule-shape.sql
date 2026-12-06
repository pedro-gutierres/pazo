-- Aplica apenas sobre a versão com objective_type e consultive_channel_rules.
-- Execute o arquivo inteiro como uma transação. Qualquer regra inconsistente interrompe a cópia.
ALTER TABLE consultive_channel_rules RENAME TO previous_consultive_channel_rules;
ALTER TABLE rules RENAME TO previous_rules;

CREATE TABLE rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  steps_json TEXT NOT NULL CHECK(json_valid(steps_json) AND json_type(steps_json)='object' AND
    json_type(steps_json,'$.qualification_questions') IS 'array' AND
    coalesce(json_extract(steps_json,'$.attendance_mode') IN ('chat','local_agenda_with_room_link'),0)),
  behavior_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(behavior_json) AND json_type(behavior_json)='object'),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO rules(id,tenant_id,name,steps_json,behavior_json,created_at,updated_at)
SELECT id,tenant_id,name,
  CASE WHEN objective_type='qualify_handoff' AND json_type(steps_json,'$.qualification_questions')='array'
    THEN steps_json END,
  behavior_json,created_at,updated_at
FROM previous_rules;

CREATE TABLE consultive_channel_rules (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK(channel IN ('whatsapp','instagram')),
  rule_id TEXT REFERENCES rules(id) ON DELETE SET NULL,
  allow_catalog_actions INTEGER NOT NULL DEFAULT 0 CHECK(allow_catalog_actions IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, channel)
);

INSERT INTO consultive_channel_rules(tenant_id,channel,rule_id,allow_catalog_actions,updated_at)
SELECT tenant_id,channel,rule_id,allow_catalog_actions,updated_at
FROM previous_consultive_channel_rules;

DROP TABLE previous_consultive_channel_rules;
DROP TABLE previous_rules;
CREATE INDEX rules_tenant ON rules(tenant_id);
CREATE INDEX idx_consultive_channel_rule ON consultive_channel_rules(rule_id) WHERE rule_id IS NOT NULL;
