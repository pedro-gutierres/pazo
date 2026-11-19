-- Appointments belong to the shared business calendar; their source conversation is channel-aware.
ALTER TABLE appointments RENAME TO appointments_legacy;
CREATE TABLE appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  contact_wa_id TEXT,
  patient_name TEXT NOT NULL,
  procedure TEXT,
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pre_agendado',
  notes TEXT,
  duration TEXT DEFAULT '30 min',
  confirmed_at TEXT,
  confirmed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  professional_id INTEGER REFERENCES professionals(id),
  professional_name TEXT,
  ends_at TEXT,
  created_by_name TEXT,
  origin_conversation_id TEXT REFERENCES conversations(id),
  origin_channel TEXT NOT NULL DEFAULT 'whatsapp'
);
INSERT INTO appointments(id,tenant_id,contact_wa_id,patient_name,procedure,scheduled_at,status,notes,duration,
  confirmed_at,confirmed_by,created_at,professional_id,professional_name,ends_at,created_by_name,origin_conversation_id,origin_channel)
SELECT id,tenant_id,contact_wa_id,patient_name,procedure,scheduled_at,status,notes,duration,
  confirmed_at,confirmed_by,created_at,professional_id,professional_name,ends_at,created_by_name,origin_conversation_id,origin_channel
FROM appointments_legacy;
DROP TABLE appointments_legacy;
CREATE INDEX idx_appointments_tenant ON appointments(tenant_id,scheduled_at);
CREATE INDEX idx_appointments_origin ON appointments(tenant_id,origin_conversation_id);

CREATE TRIGGER appointment_insert_guard BEFORE INSERT ON appointments
WHEN NEW.status!='cancelado' AND EXISTS(SELECT 1 FROM tenants WHERE id=NEW.tenant_id AND commercial_status!='legacy') BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM professionals WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND status!='cancelado'
    AND (professional_id=NEW.professional_id OR professional_id IS NULL)
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;

CREATE TRIGGER appointment_update_guard BEFORE UPDATE ON appointments
WHEN NEW.status!='cancelado' AND (NEW.scheduled_at IS NOT OLD.scheduled_at OR NEW.ends_at IS NOT OLD.ends_at
  OR NEW.professional_id IS NOT OLD.professional_id OR OLD.status='cancelado')
  AND EXISTS(SELECT 1 FROM tenants WHERE id=NEW.tenant_id AND commercial_status!='legacy') BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM professionals WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND id!=NEW.id AND status!='cancelado'
    AND (professional_id=NEW.professional_id OR professional_id IS NULL)
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;
