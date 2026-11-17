-- Migration 0023: Workspaces, Membros, Slugs Únicos e Cotas por Criador

-- 1. Slugs e Propriedade de Workspaces
ALTER TABLE users ADD COLUMN slug TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_slug ON users(slug);

ALTER TABLE tenants ADD COLUMN slug TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_slug ON tenants(slug);

ALTER TABLE tenants ADD COLUMN owner_user_id INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_tenants_owner ON tenants(owner_user_id);

-- Gerar slugs para usuários existentes (formato u_ + hex aleatório)
UPDATE users SET slug = 'u_' || lower(hex(randomblob(4))) WHERE slug IS NULL;

-- Gerar slugs para tenants existentes (formato ws_ + hex aleatório)
UPDATE tenants SET slug = 'ws_' || lower(hex(randomblob(4))) WHERE slug IS NULL;

-- Vincular owner_user_id inicial com base na tabela users
UPDATE tenants SET owner_user_id = (
  SELECT id FROM users WHERE users.tenant_id = tenants.id LIMIT 1
) WHERE owner_user_id IS NULL;

-- 2. Tabela de Membros de Workspace
CREATE TABLE IF NOT EXISTS workspace_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(workspace_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_members_workspace ON workspace_members(workspace_id);

-- Migrar membros existentes
INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, created_at)
SELECT tenant_id, id, CASE WHEN role='admin' THEN 'owner' ELSE 'member' END, created_at
FROM users WHERE tenant_id IS NOT NULL AND tenant_id != '';

-- 3. Convites para Workspaces
CREATE TABLE IF NOT EXISTS workspace_invites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin','member')),
  invited_by_user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(workspace_id, email)
);
CREATE INDEX IF NOT EXISTS idx_workspace_invites_email ON workspace_invites(email);

-- 4. Colunas de Assinatura e Cotas no Usuário
ALTER TABLE users ADD COLUMN plan_tier TEXT DEFAULT 'free' CHECK(plan_tier IN ('free','pro','ultra'));
ALTER TABLE users ADD COLUMN plan_offer_id TEXT DEFAULT 'free-v1';
ALTER TABLE users ADD COLUMN subscription_starts_at TEXT;
ALTER TABLE users ADD COLUMN subscription_ends_at TEXT;
ALTER TABLE users ADD COLUMN paddle_customer_id TEXT;
ALTER TABLE users ADD COLUMN paddle_subscription_id TEXT;
ALTER TABLE users ADD COLUMN billing_cycle TEXT;
ALTER TABLE users ADD COLUMN auto_renew INTEGER DEFAULT 1;
ALTER TABLE users ADD COLUMN commercial_status TEXT DEFAULT 'free';
ALTER TABLE users ADD COLUMN quota_anchor_at TEXT;
ALTER TABLE users ADD COLUMN quota_bridge_at TEXT;

-- Sincronizar dados de plano existentes do tenant para o usuário dono
UPDATE users SET
  plan_tier = COALESCE((SELECT plan_tier FROM tenants WHERE tenants.id = users.tenant_id), 'free'),
  plan_offer_id = COALESCE((SELECT plan_offer_id FROM tenants WHERE tenants.id = users.tenant_id), 'free-v1'),
  subscription_starts_at = (SELECT subscription_starts_at FROM tenants WHERE tenants.id = users.tenant_id),
  subscription_ends_at = (SELECT subscription_ends_at FROM tenants WHERE tenants.id = users.tenant_id),
  paddle_customer_id = (SELECT paddle_customer_id FROM tenants WHERE tenants.id = users.tenant_id),
  paddle_subscription_id = (SELECT paddle_subscription_id FROM tenants WHERE tenants.id = users.tenant_id),
  billing_cycle = (SELECT billing_cycle FROM tenants WHERE tenants.id = users.tenant_id),
  auto_renew = COALESCE((SELECT auto_renew FROM tenants WHERE tenants.id = users.tenant_id), 1),
  commercial_status = COALESCE((SELECT commercial_status FROM tenants WHERE tenants.id = users.tenant_id), 'free'),
  quota_anchor_at = (SELECT quota_anchor_at FROM tenants WHERE tenants.id = users.tenant_id),
  quota_bridge_at = (SELECT quota_bridge_at FROM tenants WHERE tenants.id = users.tenant_id)
WHERE tenant_id IS NOT NULL AND tenant_id != '';

-- 5. Trigger de Cotas Agregadas por Criador do Workspace (owner_user_id)
DROP TRIGGER IF EXISTS plan_usage_limit;
CREATE TRIGGER plan_usage_limit BEFORE INSERT ON plan_usage BEGIN
  SELECT CASE WHEN NEW.limit_value IS NOT NULL AND NEW.amount + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    JOIN tenants t_curr ON t_curr.id = pu.tenant_id
    JOIN tenants t_new ON t_new.id = NEW.tenant_id
    WHERE COALESCE(t_curr.owner_user_id, t_curr.id) = COALESCE(t_new.owner_user_id, t_new.id)
      AND pu.metric = NEW.metric
      AND (pu.month IN (COALESCE(NEW.base_month,NEW.month),NEW.carry_month)
        OR (length(pu.month)=7 AND pu.reserved_at>=COALESCE(NEW.base_month,NEW.month))) AND pu.status!='released'
      AND (NEW.grace_from IS NULL OR pu.reserved_at IS NULL OR pu.reserved_at < NEW.grace_from)
  ),0) + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    JOIN tenants t_curr ON t_curr.id = pu.tenant_id
    JOIN tenants t_new ON t_new.id = NEW.tenant_id
    WHERE COALESCE(t_curr.owner_user_id, t_curr.id) = COALESCE(t_new.owner_user_id, t_new.id)
      AND pu.metric = NEW.metric
      AND pu.reserved_at>=NEW.grace_from AND pu.status!='released'
  ),0) > NEW.limit_value THEN RAISE(ABORT,'PLAN_LIMIT') END;
  SELECT CASE WHEN NEW.grace_limit IS NOT NULL AND NEW.amount + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    JOIN tenants t_curr ON t_curr.id = pu.tenant_id
    JOIN tenants t_new ON t_new.id = NEW.tenant_id
    WHERE COALESCE(t_curr.owner_user_id, t_curr.id) = COALESCE(t_new.owner_user_id, t_new.id)
      AND pu.metric = NEW.metric
      AND pu.reserved_at>=NEW.grace_from AND pu.status!='released'
  ),0) > NEW.grace_limit THEN RAISE(ABORT,'PLAN_LIMIT') END;
END;
