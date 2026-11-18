-- Migration 0024: Vínculo de Assinatura, Faturamento e Cotas ao Usuário

-- 1. Novas colunas de ciclo de vida de faturamento na tabela users
ALTER TABLE users ADD COLUMN plan_price_id TEXT;
ALTER TABLE users ADD COLUMN plan_status TEXT DEFAULT 'trial' CHECK(plan_status IN ('trial', 'active', 'past_due', 'canceled'));
ALTER TABLE users ADD COLUMN billing_status TEXT;
ALTER TABLE users ADD COLUMN billing_event_at TEXT;
ALTER TABLE users ADD COLUMN billing_next_at TEXT;
ALTER TABLE users ADD COLUMN billing_recheck_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN billing_lock_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN billing_lock_token TEXT;
ALTER TABLE users ADD COLUMN renewal_canceled_at TEXT;
ALTER TABLE users ADD COLUMN paid_transaction_id TEXT;
ALTER TABLE users ADD COLUMN paid_access_revoked INTEGER NOT NULL DEFAULT 0;

-- 2. Sincronizar dados de faturamento existentes de tenants para users
UPDATE users SET
  plan_price_id = (SELECT plan_price_id FROM tenants WHERE tenants.id = users.tenant_id),
  plan_status = COALESCE((SELECT plan_status FROM tenants WHERE tenants.id = users.tenant_id), 'trial'),
  billing_status = (SELECT billing_status FROM tenants WHERE tenants.id = users.tenant_id),
  billing_event_at = (SELECT billing_event_at FROM tenants WHERE tenants.id = users.tenant_id),
  billing_next_at = (SELECT billing_next_at FROM tenants WHERE tenants.id = users.tenant_id),
  billing_recheck_at = COALESCE((SELECT billing_recheck_at FROM tenants WHERE tenants.id = users.tenant_id), 0),
  billing_lock_until = COALESCE((SELECT billing_lock_until FROM tenants WHERE tenants.id = users.tenant_id), 0),
  billing_lock_token = (SELECT billing_lock_token FROM tenants WHERE tenants.id = users.tenant_id),
  renewal_canceled_at = (SELECT renewal_canceled_at FROM tenants WHERE tenants.id = users.tenant_id),
  paid_transaction_id = (SELECT paid_transaction_id FROM tenants WHERE tenants.id = users.tenant_id),
  paid_access_revoked = COALESCE((SELECT paid_access_revoked FROM tenants WHERE tenants.id = users.tenant_id), 0)
WHERE tenant_id IS NOT NULL AND tenant_id != '';

-- 3. Vincular user_id a plan_usage e criar índice
ALTER TABLE plan_usage ADD COLUMN user_id INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_plan_usage_user ON plan_usage(user_id, month, metric, status);

UPDATE plan_usage SET user_id = (
  SELECT COALESCE(t.owner_user_id, u.id)
  FROM tenants t
  LEFT JOIN users u ON u.tenant_id = t.id
  WHERE t.id = plan_usage.tenant_id
  LIMIT 1
) WHERE user_id IS NULL;

-- 4. Vincular user_id a checkout_intents, plan_changes e billing_payments
ALTER TABLE checkout_intents ADD COLUMN user_id INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_checkout_intents_user ON checkout_intents(user_id);

UPDATE checkout_intents SET user_id = (
  SELECT COALESCE(t.owner_user_id, u.id)
  FROM tenants t
  LEFT JOIN users u ON u.tenant_id = t.id
  WHERE t.id = checkout_intents.tenant_id
  LIMIT 1
) WHERE user_id IS NULL;

ALTER TABLE plan_changes ADD COLUMN user_id INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_plan_changes_user ON plan_changes(user_id);

UPDATE plan_changes SET user_id = (
  SELECT COALESCE(t.owner_user_id, u.id)
  FROM tenants t
  LEFT JOIN users u ON u.tenant_id = t.id
  WHERE t.id = plan_changes.tenant_id
  LIMIT 1
) WHERE user_id IS NULL;

ALTER TABLE billing_payments ADD COLUMN user_id INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_billing_payments_user ON billing_payments(user_id);

UPDATE billing_payments SET user_id = (
  SELECT COALESCE(t.owner_user_id, u.id)
  FROM tenants t
  LEFT JOIN users u ON u.tenant_id = t.id
  WHERE t.id = billing_payments.tenant_id
  LIMIT 1
) WHERE user_id IS NULL;

-- 5. Trigger de verificação de limite de cotas por user_id
DROP TRIGGER IF EXISTS plan_usage_limit;
CREATE TRIGGER plan_usage_limit BEFORE INSERT ON plan_usage BEGIN
  SELECT CASE WHEN NEW.limit_value IS NOT NULL AND NEW.amount + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    WHERE (
      (NEW.user_id IS NOT NULL AND (pu.user_id = NEW.user_id OR pu.tenant_id = NEW.tenant_id))
      OR (NEW.user_id IS NULL AND pu.tenant_id = NEW.tenant_id)
    )
      AND pu.metric = NEW.metric
      AND (pu.month IN (COALESCE(NEW.base_month,NEW.month),NEW.carry_month)
        OR (length(pu.month)=7 AND pu.reserved_at>=COALESCE(NEW.base_month,NEW.month))) AND pu.status!='released'
      AND (NEW.grace_from IS NULL OR pu.reserved_at IS NULL OR pu.reserved_at < NEW.grace_from)
  ),0) + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    WHERE (
      (NEW.user_id IS NOT NULL AND (pu.user_id = NEW.user_id OR pu.tenant_id = NEW.tenant_id))
      OR (NEW.user_id IS NULL AND pu.tenant_id = NEW.tenant_id)
    )
      AND pu.metric = NEW.metric
      AND pu.reserved_at>=NEW.grace_from AND pu.status!='released'
  ),0) > NEW.limit_value THEN RAISE(ABORT,'PLAN_LIMIT') END;

  SELECT CASE WHEN NEW.grace_limit IS NOT NULL AND NEW.amount + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    WHERE (
      (NEW.user_id IS NOT NULL AND (pu.user_id = NEW.user_id OR pu.tenant_id = NEW.tenant_id))
      OR (NEW.user_id IS NULL AND pu.tenant_id = NEW.tenant_id)
    )
      AND pu.metric = NEW.metric
      AND pu.reserved_at>=NEW.grace_from AND pu.status!='released'
  ),0) > NEW.grace_limit THEN RAISE(ABORT,'PLAN_LIMIT') END;
END;

-- 6. Profissionais e agendas ilimitados em todos os planos.
-- Os gatilhos antigos também bloqueiam novas consultas após uma troca de plano.
DROP TRIGGER IF EXISTS appointment_plan_insert;
DROP TRIGGER IF EXISTS appointment_plan_move;
DROP TRIGGER IF EXISTS professional_plan_insert;
DROP TRIGGER IF EXISTS professional_plan_activate;
DROP VIEW IF EXISTS plan_bookable_professionals;
UPDATE plan_offers SET professionals = NULL;
