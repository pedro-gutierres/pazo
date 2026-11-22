DROP TRIGGER support_chat_reserve;
DROP INDEX support_active_thread;
DROP INDEX support_threads_user;
ALTER TABLE support_threads DROP COLUMN active;
ALTER TABLE support_threads ADD COLUMN title TEXT;
CREATE INDEX support_threads_user_activity ON support_threads(user_id,updated_at DESC,id DESC);

CREATE TRIGGER support_chat_reserve BEFORE INSERT ON support_chat_requests
WHEN NOT EXISTS(SELECT 1 FROM support_chat_requests WHERE user_id=NEW.user_id AND request_id=NEW.request_id) BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM support_threads th JOIN users u ON u.id=th.user_id
    WHERE th.id=NEW.thread_id AND th.user_id=NEW.user_id AND u.active=1
      AND th.updated_at>strftime('%Y-%m-%dT%H:%M:%fZ',NEW.updated_at/1000.0,'unixepoch','-365 days'))
    THEN RAISE(ABORT,'SUPPORT_THREAD_CHANGED') END;
  INSERT INTO support_chat_attempts(user_id,at) VALUES(NEW.user_id,NEW.updated_at);
END;
