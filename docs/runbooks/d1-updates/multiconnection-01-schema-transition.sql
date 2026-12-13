-- Ensaio local no SQLite para a transição dos Lotes 06 a 09 (múltiplas conexões e perfis de atendimento).
-- main     = banco de destino no schema consolidado atual (migrations/0001_schema.sql) com tenants e channel_accounts preservados.
-- anterior = cópia somente leitura no schema anterior (antes de attendance_profiles, attendance_bindings e channel_settings por conta).
-- Executar em conexão dedicada com foreign_keys=ON. Qualquer ambiguidade aborta a transação sem gravar nada.
-- Nenhum segredo, token ou PIN é impresso no relatório de inconsistências.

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

-- 2. No Consultivo, se Instagram tinha regra ou permissão diferente do WhatsApp, cria segundo perfil dedicado.
INSERT OR IGNORE INTO main.attendance_profiles(tenant_id, id, name, is_default, behavior_overrides_json, revision)
SELECT ig.tenant_id, 'instagram-migrated', 'Atendimento Instagram', 0, '{}', 1
FROM anterior.consultive_channel_rules ig
JOIN main.tenants t ON t.id = ig.tenant_id AND t.vertical = 'consultive'
LEFT JOIN anterior.consultive_channel_rules wa ON wa.tenant_id = ig.tenant_id AND wa.channel = 'whatsapp'
WHERE ig.channel = 'instagram'
  AND ig.rule_id IS NOT NULL
  AND wa.rule_id IS NOT NULL
  AND (wa.rule_id <> ig.rule_id OR wa.allow_catalog_actions <> ig.allow_catalog_actions)
  AND EXISTS (SELECT 1 FROM transition_guard WHERE ok = 1);

-- 3. Migra consultive_channel_rules -> consultive_attendance_rules.
-- Padrão recebe WhatsApp quando existir, senão Instagram.
INSERT OR IGNORE INTO main.consultive_attendance_rules(tenant_id, attendance_id, rule_id, allow_catalog_actions, updated_at)
SELECT
  t.id,
  'default',
  COALESCE(wa.rule_id, ig.rule_id),
  CASE WHEN wa.rule_id IS NOT NULL THEN wa.allow_catalog_actions ELSE ig.allow_catalog_actions END,
  COALESCE(wa.updated_at, ig.updated_at, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
FROM main.tenants t
LEFT JOIN anterior.consultive_channel_rules wa ON wa.tenant_id = t.id AND wa.channel = 'whatsapp' AND wa.rule_id IS NOT NULL
LEFT JOIN anterior.consultive_channel_rules ig ON ig.tenant_id = t.id AND ig.channel = 'instagram' AND ig.rule_id IS NOT NULL
WHERE t.vertical = 'consultive'
  AND COALESCE(wa.rule_id, ig.rule_id) IS NOT NULL
  AND EXISTS (SELECT 1 FROM transition_guard WHERE ok = 1);

-- Segundo perfil recebe a seleção do Instagram quando ela divergia do WhatsApp.
INSERT OR IGNORE INTO main.consultive_attendance_rules(tenant_id, attendance_id, rule_id, allow_catalog_actions, updated_at)
SELECT ig.tenant_id, 'instagram-migrated', ig.rule_id, ig.allow_catalog_actions, ig.updated_at
FROM anterior.consultive_channel_rules ig
JOIN main.attendance_profiles p ON p.tenant_id = ig.tenant_id AND p.id = 'instagram-migrated'
WHERE ig.channel = 'instagram' AND ig.rule_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM transition_guard WHERE ok = 1);

-- 4. Migra seleções de Agenda e Loja para o perfil padrão ('default').
INSERT OR IGNORE INTO main.agenda_attendance(tenant_id, attendance_id, service_ids_json, allow_catalog_actions, updated_at)
SELECT a.tenant_id, 'default', a.service_ids_json, a.allow_catalog_actions, a.updated_at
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
  CASE
    WHEN a.channel = 'instagram'
      AND EXISTS (SELECT 1 FROM main.attendance_profiles p WHERE p.tenant_id = a.tenant_id AND p.id = 'instagram-migrated')
    THEN 'instagram-migrated'
    ELSE 'default'
  END,
  1
FROM main.channel_accounts a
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

COMMIT;

DROP VIEW temp.transition_issues;
DROP TABLE temp.transition_guard;
