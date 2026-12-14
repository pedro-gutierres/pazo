-- Ensaio local no SQLite para a transição dos Lotes 06 a 09 (múltiplas conexões e perfis de atendimento).
-- main     = banco de destino no schema consolidado atual (migrations/0001_schema.sql) com tenants e channel_accounts preservados.
-- anterior = cópia somente leitura no schema anterior (antes de attendance_profiles, attendance_bindings e channel_settings por conta).
-- Executar em conexão dedicada com foreign_keys=ON. Qualquer ambiguidade aborta a transação sem gravar nada.
-- Nenhum segredo, token ou PIN é impresso no relatório de inconsistências.

CREATE TEMP VIEW transition_consultive AS
WITH channels AS (
  SELECT tenant_id, channel FROM anterior.consultive_channel_rules
  UNION SELECT tenant_id, channel FROM main.channel_accounts WHERE channel IN ('whatsapp', 'instagram')
), choices AS (
  SELECT c.tenant_id, c.channel, r.rule_id, COALESCE(r.allow_catalog_actions, 0) AS allow_catalog_actions, r.updated_at
  FROM channels c
  JOIN main.tenants t ON t.id = c.tenant_id AND t.vertical = 'consultive'
  LEFT JOIN anterior.consultive_channel_rules r USING (tenant_id, channel)
)
SELECT c.*,
  CASE WHEN c.channel = 'instagram' AND EXISTS (
    SELECT 1 FROM choices wa WHERE wa.tenant_id = c.tenant_id AND wa.channel = 'whatsapp'
      AND (wa.rule_id IS NOT c.rule_id OR wa.allow_catalog_actions <> c.allow_catalog_actions)
  ) THEN 'instagram-migrated' ELSE 'default' END AS attendance_id
FROM choices c;

CREATE TEMP VIEW transition_issues AS
-- 1. Mensagens WhatsApp antigas sem conta vinculada comprovável.
SELECT m.tenant_id, 'messages' AS scope, 'mensagem_sem_conta' AS issue
FROM anterior.messages m
WHERE m.wa_message_id IS NOT NULL AND m.channel_account_id IS NULL
UNION ALL
-- 2. Duplicidade de wa_message_id dentro da mesma conta no histórico anterior.
SELECT m.tenant_id, 'messages' AS scope, 'wa_message_id_duplicado_mesma_conta' AS issue
FROM anterior.messages m
WHERE m.wa_message_id IS NOT NULL AND m.channel_account_id IS NOT NULL
GROUP BY m.tenant_id, m.channel_account_id, m.wa_message_id
HAVING count(*) > 1
UNION ALL
-- 3. Configuração de digitação apontando para telefone inexistente ou divergente no negócio.
SELECT cs.tenant_id, 'channel_settings' AS scope, 'telefone_digitacao_divergente' AS issue
FROM anterior.channel_settings cs
WHERE cs.channel = 'whatsapp'
  AND cs.typing_indicator_phone_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM main.channel_accounts a
    WHERE a.tenant_id = cs.tenant_id AND a.channel = 'whatsapp'
      AND a.external_account_id = cs.typing_indicator_phone_id
  )
UNION ALL
-- 4. Regra consultiva antiga referenciando regra inexistente no destino.
SELECT cr.tenant_id, 'consultive_channel_rules' AS scope, 'regra_consultiva_ausente' AS issue
FROM anterior.consultive_channel_rules cr
WHERE cr.rule_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM main.rules r WHERE r.tenant_id = cr.tenant_id AND r.id = cr.rule_id
  )
UNION ALL
SELECT tenant_id, 'consultive_channel_rules', 'permissao_sem_regra'
FROM transition_consultive WHERE rule_id IS NULL AND allow_catalog_actions <> 0
UNION ALL
SELECT a.tenant_id, 'channel_accounts', 'identidade_anterior_sem_equivalente'
FROM anterior.channel_accounts a
WHERE NOT EXISTS (
  SELECT 1 FROM main.channel_accounts b
  WHERE a.id = b.id AND a.tenant_id = b.tenant_id AND a.channel = b.channel
    AND a.external_account_id = b.external_account_id
);

SELECT DISTINCT tenant_id, scope, issue FROM transition_issues ORDER BY 1, 2, 3;

CREATE TEMP TABLE transition_guard(ok INTEGER NOT NULL CHECK(ok = 1));
BEGIN IMMEDIATE;

-- Aborta antes de qualquer escrita caso exista linha ambígua ou inconsistente.
INSERT OR ROLLBACK INTO transition_guard
  SELECT NOT EXISTS (SELECT 1 FROM transition_issues);

-- 1. Cria o perfil padrão ('default') por negócio (idempotente).
INSERT OR IGNORE INTO main.attendance_profiles(tenant_id, id, name, is_default, behavior_overrides_json, revision)
SELECT t.id, 'default', 'Atendimento principal', 1, '{}', 1
FROM main.tenants t
WHERE EXISTS (SELECT 1 FROM transition_guard WHERE ok = 1);

-- 2. A projeção inclui canais sem linha que já têm conta, inclusive contas desconectadas.
INSERT OR ROLLBACK INTO main.attendance_profiles(tenant_id, id, name, is_default, behavior_overrides_json, revision)
SELECT tenant_id, 'instagram-migrated', 'Atendimento Instagram', 0, '{}', 1
FROM transition_consultive
WHERE channel = 'instagram' AND attendance_id = 'instagram-migrated'
ON CONFLICT(tenant_id, id) DO NOTHING;

INSERT OR ROLLBACK INTO main.consultive_attendance_rules(tenant_id, attendance_id, rule_id, allow_catalog_actions, updated_at)
SELECT tenant_id, attendance_id, rule_id, allow_catalog_actions, updated_at
FROM transition_consultive
WHERE rule_id IS NOT NULL AND (channel = 'whatsapp' OR attendance_id = 'instagram-migrated'
  OR NOT EXISTS (
    SELECT 1 FROM transition_consultive wa
    WHERE wa.tenant_id = transition_consultive.tenant_id AND wa.channel = 'whatsapp'
  ))
ON CONFLICT(tenant_id, attendance_id) DO NOTHING;

-- 4. Migra seleções de Agenda e Loja para o perfil padrão ('default').
INSERT OR IGNORE INTO main.agenda_attendance(tenant_id, attendance_id, service_ids_json, delay_tolerance, allow_catalog_actions, updated_at)
SELECT a.tenant_id, 'default', a.service_ids_json, a.delay_tolerance, a.allow_catalog_actions, a.updated_at
FROM anterior.agenda_attendance a
JOIN main.tenants t ON t.id = a.tenant_id
WHERE EXISTS (SELECT 1 FROM transition_guard WHERE ok = 1);

INSERT OR IGNORE INTO main.store_attendance(tenant_id, attendance_id, featured_products_json, allow_catalog_actions, updated_at)
SELECT s.tenant_id, 'default', s.featured_products_json, s.allow_catalog_actions, s.updated_at
FROM anterior.store_attendance s
JOIN main.tenants t ON t.id = s.tenant_id
WHERE EXISTS (SELECT 1 FROM transition_guard WHERE ok = 1);

-- 5. Vincula cada conta existente ao perfil equivalente (sem jamais ligar IA que estava desligada).
INSERT OR IGNORE INTO main.attendance_bindings(tenant_id, channel_account_id, attendance_id, revision)
SELECT
  a.tenant_id,
  a.id,
  COALESCE(c.attendance_id, 'default'),
  1
FROM main.channel_accounts a
LEFT JOIN transition_consultive c USING (tenant_id, channel)
WHERE a.channel IN ('whatsapp', 'instagram')
  AND EXISTS (SELECT 1 FROM transition_guard WHERE ok = 1);

-- 6. Migra indicação de digitação apenas para o número exato correspondente.
INSERT OR IGNORE INTO main.channel_settings(tenant_id, channel_account_id, typing_indicator, revision)
SELECT cs.tenant_id, a.id, 1, 1
FROM anterior.channel_settings cs
JOIN main.channel_accounts a
  ON a.tenant_id = cs.tenant_id
  AND a.channel = 'whatsapp'
  AND a.external_account_id = cs.typing_indicator_phone_id
WHERE cs.channel = 'whatsapp'
  AND cs.typing_indicator_phone_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM transition_guard WHERE ok = 1);

-- A repetição só é aceita se as projeções ainda forem equivalentes.
INSERT OR ROLLBACK INTO transition_guard
SELECT NOT EXISTS (
  SELECT 1 FROM transition_consultive c
  LEFT JOIN main.consultive_attendance_rules r USING (tenant_id, attendance_id)
  WHERE r.rule_id IS NOT c.rule_id OR COALESCE(r.allow_catalog_actions, 0) <> c.allow_catalog_actions
) AND NOT EXISTS (
  SELECT 1 FROM main.channel_accounts a
  LEFT JOIN transition_consultive c USING (tenant_id, channel)
  LEFT JOIN main.attendance_bindings b ON b.tenant_id = a.tenant_id AND b.channel_account_id = a.id
  WHERE a.channel IN ('whatsapp', 'instagram') AND b.attendance_id IS NOT COALESCE(c.attendance_id, 'default')
) AND NOT EXISTS (
  SELECT tenant_id, service_ids_json, delay_tolerance, allow_catalog_actions, updated_at
  FROM anterior.agenda_attendance
  EXCEPT
  SELECT tenant_id, service_ids_json, delay_tolerance, allow_catalog_actions, updated_at
  FROM main.agenda_attendance WHERE attendance_id = 'default'
) AND NOT EXISTS (
  SELECT tenant_id, featured_products_json, allow_catalog_actions, updated_at
  FROM anterior.store_attendance
  EXCEPT
  SELECT tenant_id, featured_products_json, allow_catalog_actions, updated_at
  FROM main.store_attendance WHERE attendance_id = 'default'
) AND NOT EXISTS (SELECT 1 FROM pragma_foreign_key_check);

COMMIT;

DROP VIEW temp.transition_issues;
DROP VIEW temp.transition_consultive;
DROP TABLE temp.transition_guard;
