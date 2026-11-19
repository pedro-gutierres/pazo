ALTER TABLE tenants ADD COLUMN monthly_responses_limit INTEGER
  CHECK(monthly_responses_limit IS NULL OR (typeof(monthly_responses_limit)='integer' AND monthly_responses_limit>=0));
ALTER TABLE tenants ADD COLUMN wa_health_status TEXT NOT NULL DEFAULT 'unknown'
  CHECK(wa_health_status IN ('unknown','connected','disconnected','error'));
ALTER TABLE tenants ADD COLUMN wa_health_error TEXT;
ALTER TABLE tenants ADD COLUMN wa_health_updated_at TEXT;
ALTER TABLE tenants ADD COLUMN wa_alert_sent_at TEXT;
ALTER TABLE tenants ADD COLUMN wa_health_failures INTEGER NOT NULL DEFAULT 0;

UPDATE tenants SET wa_health_status=CASE WHEN wa_connected_at IS NOT NULL AND access_token_enc IS NOT NULL
  THEN 'connected' ELSE 'disconnected' END, wa_health_updated_at=wa_connected_at;

CREATE TABLE whatsapp_health_alerts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  workspace_name TEXT NOT NULL,
  workspace_slug TEXT NOT NULL,
  owner_slug TEXT NOT NULL,
  incident_at TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()*1000),
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  finished_at INTEGER
);
CREATE INDEX whatsapp_health_alerts_due ON whatsapp_health_alerts(next_attempt_at,lease_until) WHERE finished_at IS NULL;
CREATE TRIGGER whatsapp_health_alert AFTER UPDATE OF wa_health_status ON tenants
WHEN NEW.wa_health_status='disconnected' AND (OLD.wa_health_status<>'disconnected' OR OLD.wa_health_error IS NULL)
  AND NEW.wa_health_error IS NOT NULL AND NEW.active=1
BEGIN
  INSERT INTO whatsapp_health_alerts(id,tenant_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at)
  SELECT lower(hex(randomblob(16))),NEW.id,u.email,NEW.name,coalesce(NEW.slug,NEW.id),coalesce(u.slug,''),NEW.wa_health_updated_at
  FROM users u WHERE u.id=NEW.owner_user_id AND u.active=1;
END;

CREATE TABLE agency_branding (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  agency_name TEXT,
  logo_r2_key TEXT,
  accent_color TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE workspace_reports (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by_user_id INTEGER NOT NULL REFERENCES users(id),
  public_token TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  period_type TEXT NOT NULL CHECK(period_type IN ('fixed_month','rolling_30d','custom')),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '{}',
  expires_at TEXT,
  revoked_at TEXT,
  last_viewed_at TEXT,
  view_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX workspace_reports_recent ON workspace_reports(tenant_id,created_at DESC,id);
CREATE INDEX agency_usage_time ON plan_usage(tenant_id,metric,status,reserved_at);
CREATE INDEX agency_leads_entered ON conversations(tenant_id,unixepoch(crm_entered_at));
CREATE INDEX agency_appointments_created ON appointments(tenant_id,created_at);
CREATE INDEX agency_appointments_confirmed ON appointments(tenant_id,confirmed_at) WHERE confirmed_at IS NOT NULL;
CREATE INDEX agency_conversions_created ON conversation_conversions(tenant_id,created_at);

-- Keep account errors first when both limits would reject a reservation.
DROP TRIGGER IF EXISTS plan_usage_limit;
CREATE TRIGGER plan_usage_limit BEFORE INSERT ON plan_usage BEGIN
  SELECT CASE WHEN NEW.limit_value IS NOT NULL AND NEW.amount + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    WHERE (
      (NEW.user_id IS NOT NULL AND (pu.user_id = NEW.user_id OR pu.tenant_id = NEW.tenant_id))
      OR (NEW.user_id IS NULL AND pu.tenant_id = NEW.tenant_id)
    )
      AND pu.metric = NEW.metric
      AND (pu.month IN (COALESCE(NEW.base_month,NEW.month),NEW.carry_month)
        OR (length(pu.month)=7 AND pu.reserved_at>=COALESCE(NEW.base_month,NEW.month))) AND pu.status!='released'
      AND (NEW.grace_from IS NULL OR pu.reserved_at IS NULL OR pu.reserved_at < NEW.grace_from)
  ),0) + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    WHERE (
      (NEW.user_id IS NOT NULL AND (pu.user_id = NEW.user_id OR pu.tenant_id = NEW.tenant_id))
      OR (NEW.user_id IS NULL AND pu.tenant_id = NEW.tenant_id)
    )
      AND pu.metric = NEW.metric
      AND pu.reserved_at>=NEW.grace_from AND pu.status!='released'
  ),0) > NEW.limit_value THEN RAISE(ABORT,'PLAN_LIMIT') END;

  SELECT CASE WHEN NEW.grace_limit IS NOT NULL AND NEW.amount + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    WHERE (
      (NEW.user_id IS NOT NULL AND (pu.user_id = NEW.user_id OR pu.tenant_id = NEW.tenant_id))
      OR (NEW.user_id IS NULL AND pu.tenant_id = NEW.tenant_id)
    )
      AND pu.metric = NEW.metric
      AND pu.reserved_at>=NEW.grace_from AND pu.status!='released'
  ),0) > NEW.grace_limit THEN RAISE(ABORT,'PLAN_LIMIT') END;

  SELECT CASE WHEN NEW.metric='responses' AND NEW.amount + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    WHERE pu.tenant_id=NEW.tenant_id AND pu.metric='responses' AND pu.status!='released'
      AND ((NEW.grace_limit IS NULL AND
        (pu.month IN (COALESCE(NEW.base_month,NEW.month),NEW.carry_month)
        OR (length(pu.month)=7 AND pu.reserved_at>=COALESCE(NEW.base_month,NEW.month))))
        OR pu.reserved_at>=NEW.grace_from)
  ),0) > (SELECT monthly_responses_limit FROM tenants WHERE id=NEW.tenant_id)
    THEN RAISE(ABORT,'WORKSPACE_PLAN_LIMIT') END;
END;
