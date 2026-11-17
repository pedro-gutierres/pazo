-- Migration 0022: Tabela de recuperação de senha e códigos de verificação
CREATE TABLE IF NOT EXISTS password_resets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT NOT NULL,
  code        TEXT NOT NULL,
  token       TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_password_resets_lookup 
  ON password_resets (email, code, used_at, expires_at);

CREATE INDEX IF NOT EXISTS idx_password_resets_token 
  ON password_resets (token);
