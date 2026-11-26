-- Migration 0051: Migração completa de cobrança Paddle -> Stripe

DROP INDEX IF EXISTS idx_paddle_subscription;
ALTER TABLE tenants DROP COLUMN paddle_customer_id;
ALTER TABLE tenants DROP COLUMN paddle_subscription_id;
ALTER TABLE tenants ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE tenants ADD COLUMN stripe_subscription_id TEXT;
CREATE UNIQUE INDEX idx_stripe_subscription ON tenants(stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;

ALTER TABLE users DROP COLUMN paddle_customer_id;
ALTER TABLE users DROP COLUMN paddle_subscription_id;
ALTER TABLE users ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE users ADD COLUMN stripe_subscription_id TEXT;

ALTER TABLE plan_changes ADD COLUMN stripe_schedule_id TEXT;
ALTER TABLE billing_payments ADD COLUMN payment_intent_id TEXT;
CREATE INDEX idx_billing_payments_pi ON billing_payments(payment_intent_id) WHERE payment_intent_id IS NOT NULL;

DROP INDEX IF EXISTS idx_paddle_inbox_due;
DROP TABLE IF EXISTS paddle_webhook_inbox;

CREATE TABLE stripe_webhook_inbox (
  event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  environment TEXT NOT NULL CHECK(environment IN ('live','sandbox')),
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','completed','rejected')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  last_error_code TEXT,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);
CREATE INDEX idx_stripe_inbox_due ON stripe_webhook_inbox(environment,status,next_attempt_at,lease_until);

DELETE FROM plan_offer_prices WHERE price_id LIKE 'pri_%';
