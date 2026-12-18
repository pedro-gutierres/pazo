-- Dois acessos: quem era Atendente (member) passa a só acompanhar (viewer).
-- Sem BEGIN/COMMIT: o D1 roda o arquivo numa transação própria e a desfaz no primeiro erro.
PRAGMA defer_foreign_keys = ON;

-- Remover a tabela pai apaga em cascata os negócios liberados: as cópias devolvem tudo no fim.
CREATE TABLE _two_roles_migration_members AS SELECT * FROM team_members;

CREATE TABLE _two_roles_migration_workspaces AS SELECT * FROM team_member_workspaces;

CREATE TABLE _two_roles_migration_invites AS SELECT * FROM team_invites;

DROP TABLE team_members;

CREATE TABLE team_members (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES account_teams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('admin','viewer')),
  all_workspaces INTEGER NOT NULL DEFAULT 0 CHECK(all_workspaces IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(team_id, user_id)
);

INSERT INTO team_members (id, team_id, user_id, role, all_workspaces, created_at, updated_at)
SELECT id, team_id, user_id, CASE role WHEN 'member' THEN 'viewer' ELSE role END, all_workspaces, created_at, updated_at
FROM _two_roles_migration_members;

CREATE INDEX team_members_user ON team_members(user_id, team_id);

DELETE FROM team_member_workspaces;

INSERT INTO team_member_workspaces (team_member_id, workspace_id)
SELECT team_member_id, workspace_id FROM _two_roles_migration_workspaces;

DROP TABLE team_invites;

CREATE TABLE team_invites (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES account_teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','viewer')),
  all_workspaces INTEGER NOT NULL DEFAULT 0 CHECK(all_workspaces IN (0,1)),
  workspace_ids_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(workspace_ids_json) AND json_type(workspace_ids_json)='array'),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by_user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(team_id, email)
);

INSERT INTO team_invites (
  id, team_id, name, email, role, all_workspaces, workspace_ids_json, token_hash,
  invited_by_user_id, expires_at, created_at
)
SELECT
  id, team_id, name, email, CASE role WHEN 'member' THEN 'viewer' ELSE role END, all_workspaces, workspace_ids_json, token_hash,
  invited_by_user_id, expires_at, created_at
FROM _two_roles_migration_invites;

CREATE INDEX team_invites_team ON team_invites(team_id, created_at);

DROP TABLE _two_roles_migration_members;

DROP TABLE _two_roles_migration_workspaces;

DROP TABLE _two_roles_migration_invites;
