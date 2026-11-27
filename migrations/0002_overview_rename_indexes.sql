-- Migration 0002: Renomeia os 5 índices da Visão geral de agency_* para overview_*
DROP INDEX IF EXISTS agency_usage_time;
DROP INDEX IF EXISTS agency_leads_entered;
DROP INDEX IF EXISTS agency_appointments_confirmed;
DROP INDEX IF EXISTS agency_appointments_created;
DROP INDEX IF EXISTS agency_conversions_created;

CREATE INDEX overview_usage_time ON plan_usage(tenant_id,metric,status,reserved_at);
CREATE INDEX overview_leads_entered ON conversations(tenant_id,unixepoch(crm_entered_at));
CREATE INDEX overview_appointments_confirmed ON appointments(tenant_id,confirmed_at) WHERE confirmed_at IS NOT NULL;
CREATE INDEX overview_appointments_created ON appointments(tenant_id,created_at);
CREATE INDEX overview_conversions_created ON conversation_conversions(tenant_id,created_at);
