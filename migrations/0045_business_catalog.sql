ALTER TABLE professionals ADD COLUMN catalog_scope_json TEXT;

UPDATE tenants
SET bot_config = json_set(bot_config, '$.procedure_items', json((
  SELECT json_group_array(json(entry)) FROM (
    SELECT json_set(item.value,'$.kind','service','$.checked',json('true')) AS entry
    FROM json_each(tenants.bot_config,'$.custom_procedures') item
    WHERE item.type='object' AND trim(coalesce(json_extract(item.value,'$.name'),''))<>''
    UNION ALL SELECT json_object('name',name.value,'kind','service','checked',json('true'))
    FROM json_each(tenants.bot_config,'$.procedures') name
    WHERE name.type='text' AND trim(name.value)<>'' AND NOT EXISTS (
      SELECT 1 FROM json_each(tenants.bot_config,'$.custom_procedures') item
      WHERE item.type='object' AND trim(json_extract(item.value,'$.name'))=trim(name.value) COLLATE NOCASE
    )
  )
)))
WHERE json_valid(bot_config)
  AND coalesce(json_array_length(bot_config,'$.procedure_items'),0)=0
  AND (json_array_length(bot_config,'$.procedures')>0 OR json_array_length(bot_config,'$.custom_procedures')>0);

UPDATE tenants
SET bot_config = json_set(bot_config, '$.procedure_items', json((
  SELECT json_group_array(json(
    CASE WHEN item.type <> 'object' OR json_extract(item.value, '$.id') IS NOT NULL THEN item.value
      ELSE json_set(item.value, '$.id', lower(hex(randomblob(16))), '$.kind', coalesce(json_extract(item.value, '$.kind'), 'service'))
    END
  ))
  FROM json_each(tenants.bot_config, '$.procedure_items') item
  WHERE item.type = 'object'
)), '$.catalog_revision', lower(hex(randomblob(16))))
WHERE json_valid(bot_config) AND json_type(bot_config, '$.procedure_items') = 'array';

-- The original empty professional list means all current and future services.
UPDATE professionals
SET catalog_scope_json = CASE
  WHEN NOT json_valid(procedures_json) THEN json_object('mode','all','ids',json_array())
  WHEN json_type(procedures_json) <> 'array' OR json_array_length(procedures_json)=0
    THEN json_object('mode','all','ids',json_array())
  ELSE json_object('mode','only','ids',json((
    SELECT json_group_array(json_extract(item.value,'$.id'))
    FROM tenants t JOIN json_each(CASE WHEN json_valid(t.bot_config) THEN t.bot_config ELSE '{}' END,'$.procedure_items') item
    WHERE t.id=professionals.tenant_id AND json_valid(t.bot_config)
      AND json_extract(item.value,'$.kind')='service'
      AND EXISTS (SELECT 1 FROM json_each(professionals.procedures_json) name
        WHERE name.type='text' AND trim(name.value)=trim(json_extract(item.value,'$.name')) COLLATE NOCASE)
  )))
END;
