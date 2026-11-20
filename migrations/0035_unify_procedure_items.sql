-- 0035_unify_procedure_items.sql
-- Unificar categorias de procedimentos em tenants.bot_config (odonto -> Odontologia, estetica -> Estética, general -> '')

UPDATE tenants
SET bot_config = replace(
  replace(
    replace(
      replace(
        replace(
          replace(bot_config, '"category":"odonto"', '"category":"Odontologia"'),
          '"category":"estetica"', '"category":"Estética"'
        ),
        '"category":"general"', '"category":""'
      ),
      '"category": "odonto"', '"category": "Odontologia"'
    ),
    '"category": "estetica"', '"category": "Estética"'
  ),
  '"category": "general"', '"category": ""'
)
WHERE json_valid(bot_config)
  AND (
    bot_config LIKE '%"category":"odonto"%'
    OR bot_config LIKE '%"category":"estetica"%'
    OR bot_config LIKE '%"category":"general"%'
    OR bot_config LIKE '%"category": "odonto"%'
    OR bot_config LIKE '%"category": "estetica"%'
    OR bot_config LIKE '%"category": "general"%'
  );
