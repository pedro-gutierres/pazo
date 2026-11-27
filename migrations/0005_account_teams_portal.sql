-- Migration 0005: Gestão centralizada de equipes no nível da conta + portal em subdomínio dinâmico
ALTER TABLE users ADD COLUMN account_kind TEXT NOT NULL DEFAULT 'owner'
  CHECK(account_kind IN ('owner','team_only'));

CREATE TABLE account_teams (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE team_members (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES account_teams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('admin','member')),
  all_workspaces INTEGER NOT NULL DEFAULT 0 CHECK(all_workspaces IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(team_id, user_id)
);

CREATE TABLE team_member_workspaces (
  team_member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (team_member_id, workspace_id)
);

CREATE TABLE team_invites (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES account_teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','member')),
  all_workspaces INTEGER NOT NULL DEFAULT 0 CHECK(all_workspaces IN (0,1)),
  workspace_ids_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(workspace_ids_json) AND json_type(workspace_ids_json)='array'),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by_user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(team_id, email)
);

CREATE INDEX team_members_user ON team_members(user_id, team_id);
CREATE INDEX team_member_workspaces_ws ON team_member_workspaces(workspace_id, team_member_id);
CREATE INDEX team_invites_team ON team_invites(team_id, created_at);

-- Migra vínculos legados (se houver em produção) antes de remover as tabelas antigas
INSERT OR IGNORE INTO account_teams (id, owner_user_id, name, slug)
SELECT
  'team-' || u.id,
  u.id,
  CASE WHEN trim(u.name) <> '' THEN trim(u.name) ELSE 'Equipe ' || u.id END,
  'equipe-' || lower(replace(coalesce(nullif(trim(u.slug), ''), cast(u.id AS TEXT)), '_', '-'))
FROM users u
WHERE EXISTS (
  SELECT 1 FROM tenants t
  JOIN workspace_members wm ON wm.workspace_id = t.id
  WHERE t.owner_user_id = u.id AND wm.user_id <> u.id AND wm.role IN ('admin','member')
);

INSERT OR IGNORE INTO team_members (id, team_id, user_id, role, all_workspaces)
SELECT
  'tm-' || at.id || '-' || wm.user_id,
  at.id,
  wm.user_id,
  CASE WHEN EXISTS (
    SELECT 1 FROM workspace_members wm2
    JOIN tenants t2 ON t2.id = wm2.workspace_id
    WHERE t2.owner_user_id = at.owner_user_id AND wm2.user_id = wm.user_id AND wm2.role = 'admin'
  ) THEN 'admin' ELSE 'member' END,
  0
FROM account_teams at
JOIN tenants t ON t.owner_user_id = at.owner_user_id
JOIN workspace_members wm ON wm.workspace_id = t.id AND wm.user_id <> at.owner_user_id AND wm.role IN ('admin','member')
GROUP BY at.id, wm.user_id;

INSERT OR IGNORE INTO team_member_workspaces (team_member_id, workspace_id)
SELECT tm.id, wm.workspace_id
FROM team_members tm
JOIN account_teams at ON at.id = tm.team_id
JOIN tenants t ON t.owner_user_id = at.owner_user_id
JOIN workspace_members wm ON wm.workspace_id = t.id AND wm.user_id = tm.user_id AND wm.role IN ('admin','member');

-- Atualiza trigger do simulador para validar permissão contra o novo modelo de equipe
DROP TRIGGER IF EXISTS attendance_simulation_validate;
CREATE TRIGGER attendance_simulation_validate BEFORE INSERT ON attendance_simulation_requests
WHEN NOT EXISTS(
  SELECT 1 FROM users u
  JOIN tenants t ON t.id = NEW.tenant_id
  WHERE u.id = NEW.user_id AND u.active = 1 AND t.active = 1 AND (
    t.owner_user_id = u.id OR EXISTS (
      SELECT 1 FROM team_members tm
      JOIN account_teams at ON at.id = tm.team_id
      WHERE at.owner_user_id = t.owner_user_id
        AND tm.user_id = u.id
        AND tm.role = 'admin'
        AND (tm.all_workspaces = 1 OR EXISTS (
          SELECT 1 FROM team_member_workspaces tmw
          WHERE tmw.team_member_id = tm.id AND tmw.workspace_id = t.id
        ))
    )
  )
) BEGIN
  SELECT RAISE(ABORT,'SIMULATION_ACCESS_CHANGED');
END;

DROP TABLE IF EXISTS workspace_invites;
DROP TABLE IF EXISTS workspace_members;
