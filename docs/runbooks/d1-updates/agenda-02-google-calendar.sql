-- Google Agenda (Marco 5, Etapa 2): ocupado do Google, anotações de mudança e eventos levados ao Google.
-- Aplicar uma vez num D1 de pré-lançamento com o schema anterior; depois rodar npm run db:check:remote.
CREATE TABLE agenda_external_busy (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  person_id INTEGER REFERENCES business_people(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  intervals_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(intervals_json) AND json_type(intervals_json)='array'),
  fetched_at INTEGER NOT NULL
);
CREATE TABLE agenda_calendar_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE integration_calendar_events (
  connection_id INTEGER NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,
  appointment_id INTEGER NOT NULL,
  external_event_id TEXT NOT NULL,
  etag TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(connection_id, appointment_id)
);
CREATE UNIQUE INDEX idx_agenda_external_busy_day ON agenda_external_busy(tenant_id, ifnull(person_id, 0), day);
CREATE INDEX idx_integration_calendar_events_appointment ON integration_calendar_events(appointment_id);
CREATE TRIGGER appointment_calendar_change_on_insert AFTER INSERT ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=NEW.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(NEW.tenant_id,NEW.id);
END;
CREATE TRIGGER appointment_calendar_change_on_update AFTER UPDATE OF scheduled_at,ends_at,duration,status,professional_id,professional_name,service_name,contact_name ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=NEW.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(NEW.tenant_id,NEW.id);
END;
CREATE TRIGGER appointment_calendar_change_on_delete AFTER DELETE ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=OLD.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(OLD.tenant_id,OLD.id);
END;
