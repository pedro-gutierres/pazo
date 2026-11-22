ALTER TABLE funnels ADD COLUMN behavior_json TEXT NOT NULL DEFAULT '{}'
  CHECK(json_valid(behavior_json) AND json_type(behavior_json)='object');

UPDATE tenants
SET bot_config = json_replace(bot_config,
  '$.channels.whatsapp',
    CASE WHEN json_type(bot_config, '$.channels.whatsapp.funnel_id') = 'text'
      THEN json_object('funnel_id', json_extract(bot_config, '$.channels.whatsapp.funnel_id'))
      ELSE json('{}') END,
  '$.channels.instagram',
    CASE WHEN json_type(bot_config, '$.channels.instagram.funnel_id') = 'text'
      THEN json_object('funnel_id', json_extract(bot_config, '$.channels.instagram.funnel_id'))
      ELSE json('{}') END
)
WHERE CASE WHEN json_valid(bot_config) THEN json_type(bot_config, '$.channels') = 'object' ELSE 0 END;
