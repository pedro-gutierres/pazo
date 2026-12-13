-- Ensaio local no SQLite, somente para o recorte de preferências do Tráfego.
-- main = cópia de destino com schema novo e identidades preservadas.
-- anterior = cópia somente leitura com schema anterior à separação por conexão.
-- Executar em conexão dedicada com erro interrompendo a execução.
-- O relatório contém somente negócio, canal e motivo. Nunca imprimir chaves ou tokens.
CREATE TEMP VIEW tracking_candidates AS
WITH preferences(tenant_id,channel,enabled,dataset_id,dataset_account) AS (
  SELECT tenant_id,'whatsapp',meta_whatsapp_enabled,meta_whatsapp_dataset_id,meta_whatsapp_dataset_account
  FROM anterior.workspace_tracking_configs
  UNION ALL
  SELECT tenant_id,'instagram',meta_instagram_enabled,meta_instagram_dataset_id,meta_instagram_dataset_account
  FROM anterior.workspace_tracking_configs
), identities AS (
  SELECT p.*,a.id AS account_id,a.external_account_id,a.waba_id,a.connection_version,
    count(a.id) OVER (PARTITION BY p.tenant_id,p.channel) AS matches
  FROM preferences p LEFT JOIN anterior.channel_accounts a
    ON a.tenant_id=p.tenant_id AND a.channel=p.channel AND a.status='connected'
)
SELECT i.*,CASE
  WHEN i.matches=0 AND (i.enabled=0 OR i.dataset_id IS NOT NULL) THEN 'sem_conexao'
  WHEN i.matches>1 THEN 'origem_ambigua'
  WHEN i.matches=1 AND b.id IS NULL THEN 'destino_divergente'
  WHEN i.dataset_id IS NOT NULL AND (nullif(trim(i.dataset_id),'') IS NULL
    OR nullif(trim(i.dataset_account),'') IS NULL OR i.dataset_account IS NOT
    CASE i.channel WHEN 'whatsapp' THEN i.waba_id ELSE i.external_account_id END)
    THEN 'conjunto_divergente'
  WHEN k.channel_account_id IS NOT NULL AND (k.enabled<>i.enabled OR k.dataset_id IS NOT i.dataset_id
    OR k.dataset_account IS NOT i.dataset_account) THEN 'preferencia_ja_alterada'
END AS issue
FROM identities i
LEFT JOIN main.channel_accounts b ON b.id=i.account_id AND b.tenant_id=i.tenant_id
  AND b.channel=i.channel AND b.external_account_id=i.external_account_id AND b.status='connected'
  AND b.connection_version=i.connection_version AND b.waba_id IS i.waba_id
LEFT JOIN main.connection_tracking_configs k ON k.tenant_id=i.tenant_id AND k.channel_account_id=i.account_id;

SELECT DISTINCT tenant_id,channel,issue FROM tracking_candidates WHERE issue IS NOT NULL ORDER BY 1,2,3;

-- Transação local. Qualquer pendência impede inclusive a cópia das linhas válidas.
-- A tabela de asserção é temporária e não integra o schema de destino.
CREATE TEMP TABLE tracking_guard(ok INTEGER NOT NULL CHECK(ok=1));
BEGIN IMMEDIATE;
INSERT OR ROLLBACK INTO tracking_guard SELECT NOT EXISTS(SELECT 1 FROM tracking_candidates WHERE issue IS NOT NULL);
INSERT OR ROLLBACK INTO main.connection_tracking_configs(tenant_id,channel_account_id,enabled,dataset_id,dataset_account)
  SELECT tenant_id,account_id,enabled,dataset_id,dataset_account FROM tracking_candidates
  WHERE matches=1 AND EXISTS(SELECT 1 FROM tracking_guard WHERE ok=1)
  ON CONFLICT(tenant_id,channel_account_id) DO NOTHING;
COMMIT;
DROP VIEW temp.tracking_candidates;
DROP TABLE temp.tracking_guard;
