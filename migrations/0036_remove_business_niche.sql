-- 0036_remove_business_niche.sql
-- Remove a coluna business_niche (lista fixa de nicho). Saúde agora é um módulo opcional
-- dentro de modules_json, como agenda/crm/followup/tracking.

-- Migra qualquer workspace que já estava marcado como dentistry/aesthetics/health para
-- ativar o módulo "health" em modules_json.
UPDATE tenants
SET modules_json = json_set(modules_json, '$.health', json('true'))
WHERE business_niche IN ('dentistry', 'aesthetics', 'health');

ALTER TABLE tenants DROP COLUMN business_niche;
