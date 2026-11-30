ALTER TABLE whatsapp_health_alerts
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'whatsapp' CHECK(kind IN ('whatsapp','attendance_claude'));

CREATE TABLE attendance_qualification_evidence (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  question_id INTEGER NOT NULL CHECK(question_id > 0),
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  excerpt TEXT NOT NULL,
  PRIMARY KEY (tenant_id, conversation_id, rule_id, rule_version, question_id)
);

CREATE TABLE attendance_claude_circuits (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  failures INTEGER NOT NULL DEFAULT 0,
  incident_id TEXT,
  open_until INTEGER NOT NULL DEFAULT 0,
  probe_token TEXT,
  probe_until INTEGER NOT NULL DEFAULT 0
);

CREATE TRIGGER attendance_claude_alert AFTER UPDATE OF incident_id ON attendance_claude_circuits
WHEN NEW.incident_id IS NOT NULL AND OLD.incident_id IS NULL
BEGIN
  INSERT INTO whatsapp_health_alerts(id,tenant_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,kind)
  SELECT NEW.incident_id,t.id,u.email,t.name,coalesce(t.slug,t.id),coalesce(u.slug,''),datetime('now'),'attendance_claude'
  FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=NEW.tenant_id AND t.active=1 AND u.active=1;
END;
