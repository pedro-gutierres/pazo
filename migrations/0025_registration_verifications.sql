CREATE TABLE IF NOT EXISTS registration_verifications (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  token_hash TEXT,
  expires_at TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
