-- Apply after the Worker has switched to service_id.
ALTER TABLE appointments DROP COLUMN appointment_type;
DROP TABLE agenda_import_batches;
UPDATE funnels SET steps_json=json_set(json_remove(steps_json,'$.duration'),'$.service_id',NULL)
WHERE objective_type='qualify_handoff'
  AND json_extract(steps_json,'$.attendance_mode') IN ('local_agenda','local_agenda_with_room_link')
  AND json_type(steps_json,'$.service_id') IS NULL;
ALTER TABLE appointment_blocks DROP COLUMN batch_id;
ALTER TABLE appointment_blocks DROP COLUMN source;

CREATE TRIGGER appointment_professional_required_on_insert BEFORE INSERT ON appointments
WHEN NOT EXISTS (
  SELECT 1 FROM professionals WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id
) BEGIN
  SELECT RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED');
END;
CREATE TRIGGER appointment_professional_required_on_update BEFORE UPDATE OF professional_id ON appointments
WHEN NOT EXISTS (
  SELECT 1 FROM professionals WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id
) BEGIN
  SELECT RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED');
END;

DROP TRIGGER appointment_insert_guard;
DROP TRIGGER appointment_update_guard;

CREATE TRIGGER appointment_insert_guard BEFORE INSERT ON appointments
WHEN NEW.status!='cancelado' BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM professionals WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND status!='cancelado'
    AND professional_id=NEW.professional_id
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;

CREATE TRIGGER appointment_update_guard BEFORE UPDATE ON appointments
WHEN NEW.status!='cancelado' AND (NEW.scheduled_at IS NOT OLD.scheduled_at OR NEW.ends_at IS NOT OLD.ends_at
  OR NEW.professional_id IS NOT OLD.professional_id OR OLD.status='cancelado') BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM professionals WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND id!=NEW.id AND status!='cancelado'
    AND professional_id=NEW.professional_id
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;
