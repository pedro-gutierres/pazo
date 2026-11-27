-- Migration 0004: Renomeia o domínio de funis de atendimento para regras (rules)
DROP INDEX IF EXISTS funnels_tenant;
ALTER TABLE funnels RENAME TO rules;
CREATE INDEX rules_tenant ON rules(tenant_id, active);

ALTER TABLE appointments RENAME COLUMN ai_funnel_revision TO ai_rule_revision;

UPDATE tenants
SET bot_config = json_remove(
  json_set(bot_config, '$.channels.whatsapp.rule_id', json_extract(bot_config, '$.channels.whatsapp.funnel_id')),
  '$.channels.whatsapp.funnel_id'
)
WHERE json_valid(bot_config) AND json_extract(bot_config, '$.channels.whatsapp.funnel_id') IS NOT NULL;

UPDATE tenants
SET bot_config = json_remove(
  json_set(bot_config, '$.channels.instagram.rule_id', json_extract(bot_config, '$.channels.instagram.funnel_id')),
  '$.channels.instagram.funnel_id'
)
WHERE json_valid(bot_config) AND json_extract(bot_config, '$.channels.instagram.funnel_id') IS NOT NULL;
