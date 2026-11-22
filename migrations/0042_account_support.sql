CREATE TABLE attendance_simulation_requests (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','completed','failed')),
  lease TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  reply TEXT,
  PRIMARY KEY(tenant_id,user_id,request_id)
);
CREATE INDEX attendance_simulation_pending ON attendance_simulation_requests(tenant_id,lease_until,user_id) WHERE status='pending';
CREATE INDEX attendance_simulation_cleanup ON attendance_simulation_requests(updated_at);

INSERT INTO attendance_simulation_requests
  (tenant_id,user_id,request_id,payload_hash,status,lease,lease_until,updated_at,reply)
SELECT tenant_id,user_id,request_id,payload_hash,status,lease,lease_until,updated_at,reply
FROM support_chat_requests WHERE kind='simulation';

CREATE TABLE attendance_simulation_attempts (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL
);
CREATE INDEX attendance_simulation_attempts_tenant ON attendance_simulation_attempts(tenant_id,at,user_id);
CREATE INDEX attendance_simulation_attempts_time ON attendance_simulation_attempts(at);

CREATE TRIGGER attendance_simulation_validate BEFORE INSERT ON attendance_simulation_requests
WHEN NOT EXISTS(SELECT 1 FROM users u JOIN tenants t ON t.id=NEW.tenant_id
  LEFT JOIN workspace_members wm ON wm.workspace_id=t.id AND wm.user_id=u.id
  WHERE u.id=NEW.user_id AND u.active=1 AND t.active=1 AND (t.owner_user_id=u.id OR wm.role IN ('owner','admin'))) BEGIN
  SELECT RAISE(ABORT,'SIMULATION_ACCESS_CHANGED');
END;

CREATE TRIGGER attendance_simulation_attempt_limit BEFORE INSERT ON attendance_simulation_attempts BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM attendance_simulation_requests
    WHERE tenant_id=NEW.tenant_id AND user_id=NEW.user_id AND status='pending' AND lease_until>NEW.at)
    OR (SELECT COUNT(*) FROM attendance_simulation_requests
    WHERE tenant_id=NEW.tenant_id AND status='pending' AND lease_until>NEW.at)>=4
    THEN RAISE(ABORT,'SIMULATION_BUSY') END;
  SELECT CASE WHEN (SELECT COUNT(*) FROM attendance_simulation_attempts WHERE tenant_id=NEW.tenant_id AND at>NEW.at-60000)>=40
    OR (SELECT COUNT(*) FROM attendance_simulation_attempts WHERE tenant_id=NEW.tenant_id AND user_id=NEW.user_id AND at>NEW.at-60000)>=12
    THEN RAISE(ABORT,'SIMULATION_RATE_LIMIT') END;
END;

CREATE TRIGGER attendance_simulation_reserve BEFORE INSERT ON attendance_simulation_requests
WHEN NOT EXISTS(SELECT 1 FROM attendance_simulation_requests
  WHERE tenant_id=NEW.tenant_id AND user_id=NEW.user_id AND request_id=NEW.request_id) BEGIN
  INSERT INTO attendance_simulation_attempts(tenant_id,user_id,at) VALUES(NEW.tenant_id,NEW.user_id,NEW.updated_at);
END;

CREATE TRIGGER attendance_simulation_retry BEFORE UPDATE OF lease ON attendance_simulation_requests
WHEN NEW.status='pending' BEGIN
  INSERT INTO attendance_simulation_attempts(tenant_id,user_id,at) VALUES(NEW.tenant_id,NEW.user_id,NEW.updated_at);
END;

-- Keep the existing history while replacing the workspace-scoped tables.
CREATE TABLE support_threads_before_account AS
SELECT id,user_id,updated_at,
  CASE WHEN active=1 AND ROW_NUMBER() OVER (
    PARTITION BY user_id ORDER BY active DESC,updated_at DESC,id DESC
  )=1 THEN 1 ELSE 0 END AS active
FROM support_threads;

CREATE TABLE support_messages_before_account AS
SELECT id,thread_id,role,content,COALESCE(request_id,'legacy-' || id) AS request_id,created_at
FROM support_messages;

DROP TABLE support_chat_requests;
DROP TABLE support_chat_attempts;
DROP TABLE support_messages;
DROP TABLE support_threads;

CREATE TABLE support_threads (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX support_active_thread ON support_threads(user_id) WHERE active=1;
CREATE INDEX support_thread_retention ON support_threads(updated_at);
CREATE INDEX support_threads_user ON support_threads(user_id);

CREATE TABLE support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id TEXT NOT NULL REFERENCES support_threads(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('user','assistant')),
  content TEXT NOT NULL,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX support_messages_thread ON support_messages(thread_id,id);
INSERT INTO support_threads(id,user_id,active,updated_at)
SELECT id,user_id,active,updated_at FROM support_threads_before_account;

INSERT INTO support_messages(id,thread_id,role,content,request_id,created_at)
SELECT id,thread_id,role,content,request_id,created_at FROM support_messages_before_account;

DROP TABLE support_messages_before_account;
DROP TABLE support_threads_before_account;

CREATE TRIGGER support_message_activity AFTER INSERT ON support_messages BEGIN
  UPDATE support_threads SET updated_at=NEW.created_at WHERE id=NEW.thread_id;
END;

CREATE TABLE support_chat_requests (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  thread_id TEXT NOT NULL REFERENCES support_threads(id) ON DELETE CASCADE,
  payload_hash TEXT NOT NULL,
  message TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','completed','failed')),
  lease TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  reply TEXT,
  PRIMARY KEY(user_id,request_id)
);
CREATE INDEX support_chat_pending ON support_chat_requests(user_id,lease_until) WHERE status='pending';
CREATE INDEX support_chat_requests_thread ON support_chat_requests(thread_id);

CREATE TABLE support_chat_attempts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL
);
CREATE INDEX support_chat_attempts_user ON support_chat_attempts(user_id,at);
CREATE INDEX support_chat_attempts_time ON support_chat_attempts(at);

CREATE TRIGGER support_chat_attempt_limit BEFORE INSERT ON support_chat_attempts BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM support_chat_requests
    WHERE user_id=NEW.user_id AND status='pending' AND lease_until>NEW.at)
    THEN RAISE(ABORT,'SUPPORT_BUSY') END;
  SELECT CASE WHEN (SELECT COUNT(*) FROM support_chat_attempts WHERE user_id=NEW.user_id AND at>NEW.at-60000)>=12
    THEN RAISE(ABORT,'SUPPORT_RATE_LIMIT') END;
END;

CREATE TRIGGER support_chat_reserve BEFORE INSERT ON support_chat_requests
WHEN NOT EXISTS(SELECT 1 FROM support_chat_requests WHERE user_id=NEW.user_id AND request_id=NEW.request_id) BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM support_threads th JOIN users u ON u.id=th.user_id
    WHERE th.id=NEW.thread_id AND th.user_id=NEW.user_id AND th.active=1 AND u.active=1)
    THEN RAISE(ABORT,'SUPPORT_THREAD_CHANGED') END;
  INSERT INTO support_chat_attempts(user_id,at) VALUES(NEW.user_id,NEW.updated_at);
END;

CREATE TRIGGER support_chat_inserted AFTER INSERT ON support_chat_requests BEGIN
  INSERT INTO support_messages(thread_id,role,content,request_id)
    VALUES(NEW.thread_id,'user',NEW.message,NEW.request_id);
  UPDATE support_chat_requests SET message=NULL WHERE rowid=NEW.rowid;
END;

CREATE TRIGGER support_chat_retry BEFORE UPDATE OF lease ON support_chat_requests
WHEN NEW.status='pending' BEGIN
  INSERT INTO support_chat_attempts(user_id,at) VALUES(NEW.user_id,NEW.updated_at);
END;

CREATE TRIGGER support_chat_answered AFTER UPDATE OF status ON support_chat_requests
WHEN NEW.status='completed' AND OLD.status='pending' BEGIN
  INSERT INTO support_messages(thread_id,role,content,request_id)
    VALUES(NEW.thread_id,'assistant',NEW.reply,NEW.request_id);
  UPDATE support_chat_requests SET reply=NULL WHERE rowid=NEW.rowid;
END;
