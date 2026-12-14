-- Cópias em modo somente leitura: main no schema atual, anterior no schema de b34d81d.
-- Uma divergência identifica candidatos para investigação, inclusive edições legítimas.
WITH account_delta AS (
  SELECT
    CASE
      WHEN a.id IS NULL THEN 'conexao_anterior_sem_equivalente'
      WHEN r.rule_id IS NOT old_rule.rule_id
        OR COALESCE(r.allow_catalog_actions, 0) <> COALESCE(old_rule.allow_catalog_actions, 0)
        THEN 'regra_ou_permissao_divergente'
    END AS issue
  FROM anterior.channel_accounts old_account
  JOIN anterior.tenants t ON t.id = old_account.tenant_id AND t.vertical = 'consultive'
  LEFT JOIN main.channel_accounts a
    ON a.tenant_id = old_account.tenant_id AND a.id = old_account.id
    AND a.channel = old_account.channel AND a.external_account_id = old_account.external_account_id
  LEFT JOIN anterior.consultive_channel_rules old_rule
    ON old_rule.tenant_id = old_account.tenant_id AND old_rule.channel = old_account.channel
  LEFT JOIN main.attendance_bindings b ON b.tenant_id = a.tenant_id AND b.channel_account_id = a.id
  LEFT JOIN main.consultive_attendance_rules r
    ON r.tenant_id = b.tenant_id AND r.attendance_id = b.attendance_id
), differences AS (
  SELECT issue FROM account_delta WHERE issue IS NOT NULL
  UNION ALL
  SELECT 'tolerancia_ou_selecao_divergente'
  FROM anterior.agenda_attendance old_selection
  LEFT JOIN main.attendance_profiles p
    ON p.tenant_id = old_selection.tenant_id AND p.is_default = 1
  LEFT JOIN main.agenda_attendance a ON a.tenant_id = p.tenant_id AND a.attendance_id = p.id
  WHERE a.tenant_id IS NULL OR a.delay_tolerance IS NOT old_selection.delay_tolerance
    OR a.service_ids_json IS NOT old_selection.service_ids_json
    OR a.allow_catalog_actions IS NOT old_selection.allow_catalog_actions
)
SELECT issue, count(*) AS affected FROM differences GROUP BY issue ORDER BY issue;
