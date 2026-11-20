-- 0037_remove_template_business_niche.sql
-- Remove a coluna business_niche de workspace_templates.

UPDATE workspace_templates
SET modules_json = json_set(modules_json, '$.health', json('true'))
WHERE business_niche IN ('dentistry', 'aesthetics', 'health');

ALTER TABLE workspace_templates DROP COLUMN business_niche;
