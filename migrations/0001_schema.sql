-- Pazo consolidated schema (pre-launch baseline)
-- While pre-launch, keep schema changes consolidated here. After production launch, add sequential NNNN_<domain>_<description>.sql migrations.

-- ============================================================================
-- TABLES
-- ============================================================================
-- [1. Account & Workspaces]
CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
, active INTEGER NOT NULL DEFAULT 1, google_subject TEXT, slug TEXT, plan_tier TEXT DEFAULT 'free' CHECK(plan_tier IN ('free','pro','ultra')), plan_offer_id TEXT DEFAULT 'free-v1', subscription_starts_at TEXT, subscription_ends_at TEXT, billing_cycle TEXT, auto_renew INTEGER DEFAULT 1, commercial_status TEXT DEFAULT 'free', quota_anchor_at TEXT, quota_bridge_at TEXT, plan_price_id TEXT, billing_status TEXT, billing_event_at TEXT, billing_next_at TEXT, billing_recheck_at INTEGER NOT NULL DEFAULT 0, billing_lock_until INTEGER NOT NULL DEFAULT 0, billing_lock_token TEXT, renewal_canceled_at TEXT, paid_transaction_id TEXT, paid_access_revoked INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','superadmin')), plan_status TEXT NOT NULL DEFAULT 'active' CHECK(plan_status IN ('active','past_due','canceled')), stripe_customer_id TEXT, stripe_subscription_id TEXT, account_kind TEXT NOT NULL DEFAULT 'owner' CHECK(account_kind IN ('owner','team_only')), session_version INTEGER NOT NULL DEFAULT 1);
-- [1. Account & Workspaces]
CREATE TABLE auth_rate_limits (
  bucket_key TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  window_ends_at INTEGER NOT NULL,
  locked_until INTEGER NOT NULL,
  expires_at INTEGER GENERATED ALWAYS AS (max(window_ends_at,locked_until)) STORED
);
CREATE INDEX auth_rate_limits_expiry ON auth_rate_limits(expires_at);
-- [1. Account & Workspaces]
CREATE TABLE password_resets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  token_hash  TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
-- [1. Account & Workspaces]
CREATE TABLE registration_verifications (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  token_hash TEXT,
  expires_at TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
-- [2. Billing & Plans]
CREATE TABLE plan_offers (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  name TEXT NOT NULL,
  responses INTEGER,
  transcription INTEGER,
  images INTEGER,
  professionals INTEGER,
  voice INTEGER,
  monthly INTEGER NOT NULL,
  yearly INTEGER NOT NULL,
  published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1)), workspaces INTEGER,
  UNIQUE(plan_id,version)
);
-- [1. Account & Workspaces]
CREATE TABLE tenants (
  id               TEXT PRIMARY KEY,                 -- ex: "estudio-aurora"
  name             TEXT NOT NULL,
  business_profile TEXT NOT NULL DEFAULT '{}',       -- JSON: perfil do negócio
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  legal_name TEXT, cnpj TEXT, admin_phone TEXT, responsible_name TEXT, contact_email TEXT,
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0,1)), test_label TEXT,
  slug TEXT, owner_user_id INTEGER REFERENCES users(id),
  -- Modelo do negócio (src/shared/business-presets.ts): única fonte da estrutura, travado na criação.
  preset_id TEXT NOT NULL DEFAULT 'agenda_services'
    CHECK(preset_id IN ('agenda_services','agenda_services_products','orders_menu','orders_retail','link_sales','consultive_leads','quotes_services')),
  -- Motor principal derivado do modelo (presetVerticalSql); não é gravável.
  vertical TEXT GENERATED ALWAYS AS (CASE preset_id WHEN 'agenda_services' THEN 'agenda' WHEN 'agenda_services_products' THEN 'agenda' WHEN 'orders_menu' THEN 'orders' WHEN 'orders_retail' THEN 'orders' WHEN 'link_sales' THEN 'store' WHEN 'consultive_leads' THEN 'consultive' WHEN 'quotes_services' THEN 'quotes' END) VIRTUAL,
  niche_template TEXT,
  monthly_responses_limit INTEGER
    CHECK(monthly_responses_limit IS NULL OR (typeof(monthly_responses_limit)='integer' AND monthly_responses_limit>=0)),
  creation_request_id TEXT,
  creation_request_hash TEXT
, deleted_at TEXT);
CREATE UNIQUE INDEX idx_tenants_owner_creation_request
  ON tenants(owner_user_id, creation_request_id)
  WHERE creation_request_id IS NOT NULL;
-- [1. Account & Workspaces]
CREATE TABLE business_addons (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  addon TEXT NOT NULL CHECK(addon IN ('crm','followup','tracking')),
  enabled_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, addon)
);
-- [1. Account & Workspaces]
CREATE TABLE account_teams (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- [1. Account & Workspaces]
CREATE TABLE team_members (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES account_teams(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('admin','member','viewer')),
  all_workspaces INTEGER NOT NULL DEFAULT 0 CHECK(all_workspaces IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(team_id, user_id)
);
-- [1. Account & Workspaces]
CREATE TABLE team_member_workspaces (
  team_member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (team_member_id, workspace_id)
);
-- [1. Account & Workspaces]
CREATE TABLE team_invites (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES account_teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','member','viewer')),
  all_workspaces INTEGER NOT NULL DEFAULT 0 CHECK(all_workspaces IN (0,1)),
  workspace_ids_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(workspace_ids_json) AND json_type(workspace_ids_json)='array'),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by_user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(team_id, email)
);
-- [1. Account & Workspaces]
CREATE TABLE team_invite_password_limits (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  window_ends_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts > 0)
);
-- [2. Billing & Plans]
CREATE TABLE plan_offer_prices (
  environment TEXT NOT NULL,
  price_id TEXT NOT NULL,
  offer_id TEXT NOT NULL REFERENCES plan_offers(id),
  cycle TEXT NOT NULL CHECK(cycle IN ('monthly','yearly')),
  PRIMARY KEY(environment,price_id)
);
-- [2. Billing & Plans]
CREATE TABLE plan_usage (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  month TEXT NOT NULL,
  metric TEXT NOT NULL CHECK(metric IN ('responses','transcription','images','voice')),
  request_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount>0),
  limit_value INTEGER,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','completed','released')), reserved_at TEXT, carry_month TEXT, base_month TEXT, grace_from TEXT, grace_limit INTEGER, user_id INTEGER REFERENCES users(id),
  PRIMARY KEY(tenant_id,metric,request_id)
);
-- [2. Billing & Plans]
CREATE TABLE plan_changes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  subscription_id TEXT NOT NULL,
  plan_tier TEXT NOT NULL CHECK(plan_tier IN ('free','pro','ultra')),
  billing_cycle TEXT NOT NULL CHECK(billing_cycle IN ('monthly','yearly')),
  price_id TEXT,
  auto_renew INTEGER NOT NULL CHECK(auto_renew IN (0,1)),
  effective_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'prepared' CHECK(status IN ('prepared','applied','completed','superseded','failed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, offer_id TEXT REFERENCES plan_offers(id), expected_amount INTEGER, undo_requested INTEGER NOT NULL DEFAULT 0, user_id INTEGER REFERENCES users(id), stripe_schedule_id TEXT);
-- [2. Billing & Plans]
CREATE TABLE plan_offer_migrations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  subscription_id TEXT NOT NULL,
  source_offer_id TEXT NOT NULL REFERENCES plan_offers(id),
  target_offer_id TEXT NOT NULL REFERENCES plan_offers(id),
  cycle TEXT NOT NULL CHECK(cycle IN ('monthly','yearly')),
  effective_at TEXT NOT NULL,
  accept_by TEXT NOT NULL,
  email_to TEXT NOT NULL,
  notice_started_at TEXT,
  notice_sent_at TEXT,
  notice_id TEXT,
  notice_delivered_at TEXT,
  accepted_at TEXT,
  accepted_by INTEGER,
  status TEXT NOT NULL DEFAULT 'notice_pending' CHECK(status IN ('notice_pending','offered','accepted','completed','canceled','deferred','review'))
);
-- [2. Billing & Plans]
CREATE TABLE checkout_intents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly','yearly')),
  transaction_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
, plan_tier TEXT CHECK(plan_tier IN ('pro','ultra')), auto_renew INTEGER NOT NULL DEFAULT 1 CHECK(auto_renew IN (0,1)), offer_id TEXT REFERENCES plan_offers(id), price_id TEXT, expected_amount INTEGER, user_id INTEGER REFERENCES users(id));
-- [2. Billing & Plans]
CREATE TABLE billing_events (
  event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  occurred_at TEXT NOT NULL,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- [2. Billing & Plans]
CREATE TABLE billing_payments (
  transaction_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  subscription_id TEXT NOT NULL,
  offer_id TEXT NOT NULL REFERENCES plan_offers(id),
  price_id TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  amount INTEGER, user_id INTEGER REFERENCES users(id), payment_intent_id TEXT,
  UNIQUE(subscription_id,starts_at)
);
-- [2. Billing & Plans]
CREATE TABLE billing_adjustments (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL,
  action TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);
-- [2. Billing & Plans]
CREATE TABLE billing_reviews (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TEXT
);
-- [2. Billing & Plans]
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
-- [3. Channels & Conversations]
CREATE TABLE channel_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  channel TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), access_token_enc TEXT, business_portfolio_id TEXT, display_name TEXT, username TEXT, status TEXT NOT NULL DEFAULT 'connected'
  CHECK (status IN ('connected', 'disconnected', 'error')), last_error TEXT, connected_at TEXT, updated_at TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', connection_version INTEGER NOT NULL DEFAULT 0, ai_enabled INTEGER NOT NULL DEFAULT 0 CHECK (ai_enabled IN (0, 1)), ai_version INTEGER NOT NULL DEFAULT 0,
  -- WhatsApp: conta (WABA), modo de conexão, PIN de registro e saúde da conexão na Meta.
  waba_id TEXT,
  connection_mode TEXT CHECK (connection_mode IN ('cloud','coexistence')),
  registration_pin_enc TEXT,
  diagnosed_at TEXT,
  health_status TEXT NOT NULL DEFAULT 'unknown' CHECK (health_status IN ('unknown','connected','disconnected','error')),
  health_error TEXT,
  health_updated_at TEXT,
  health_failures INTEGER NOT NULL DEFAULT 0,
  alert_sent_at TEXT,
  UNIQUE(tenant_id, channel, external_account_id)
);
-- [3. Channels & Conversations]
CREATE TABLE channel_settings (
  tenant_id TEXT NOT NULL,
  channel_account_id INTEGER NOT NULL,
  typing_indicator INTEGER NOT NULL DEFAULT 0 CHECK(typing_indicator IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, channel_account_id),
  FOREIGN KEY (tenant_id, channel_account_id) REFERENCES channel_accounts(tenant_id, id) ON DELETE CASCADE
);
-- [3. Channels & Conversations]
CREATE TABLE operational_alerts (
  id TEXT PRIMARY KEY,
  channel_account_id INTEGER,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  workspace_name TEXT NOT NULL,
  workspace_slug TEXT NOT NULL,
  owner_slug TEXT NOT NULL,
  incident_at TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()*1000),
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  finished_at INTEGER,
  channel TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('channel_health','attendance_claude')),
  FOREIGN KEY(tenant_id,channel_account_id) REFERENCES channel_accounts(tenant_id,id)
);
-- [4. Attendance & Vertical Config]
CREATE TABLE attendance_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  behavior_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(behavior_json) AND json_type(behavior_json)='object'),
  faq_items_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(faq_items_json) AND json_type(faq_items_json)='array'),
  objections_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(objections_json) AND json_type(objections_json)='array'),
  escalation_rule TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Marcos do atendimento: o primeiro teste como cliente fica guardado para a jornada do Início.
CREATE TABLE attendance_milestones (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  first_simulated_at TEXT
);
CREATE TABLE attendance_product_requests (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, conversation_id)
);
-- Dúvidas que a IA não soube responder: o dono responde no Início e a resposta vai ao cliente.
CREATE TABLE attendance_owner_questions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','expired')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  answered_at TEXT
);
CREATE INDEX idx_attendance_owner_questions_open
  ON attendance_owner_questions(tenant_id, status, created_at);
-- Último caso grave de cada conversa: o Início mostra enquanto a conversa segue pausada.
CREATE TABLE attendance_grave_cases (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, conversation_id)
);
CREATE TABLE agenda_config (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  schedule_mode TEXT CHECK (schedule_mode IN ('pazo','dedicated','external_manual','request')),
  agenda_ready_at TEXT,
  agenda_reviewed_at TEXT,
  confirm_eve INTEGER NOT NULL DEFAULT 1 CHECK(confirm_eve IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE attendance_profiles (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0, 1)),
  behavior_overrides_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(behavior_overrides_json) AND json_type(behavior_overrides_json)='object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  archived_at TEXT,
  creation_request_id TEXT,
  creation_payload_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, id),
  CHECK(NOT (is_default = 1 AND archived_at IS NOT NULL))
);
CREATE UNIQUE INDEX idx_attendance_profiles_default ON attendance_profiles(tenant_id) WHERE is_default = 1 AND archived_at IS NULL;
CREATE UNIQUE INDEX idx_attendance_profiles_request ON attendance_profiles(tenant_id, creation_request_id) WHERE creation_request_id IS NOT NULL;
CREATE TABLE attendance_bindings (
  tenant_id TEXT NOT NULL,
  channel_account_id INTEGER NOT NULL,
  attendance_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, channel_account_id),
  FOREIGN KEY (tenant_id, channel_account_id) REFERENCES channel_accounts(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, attendance_id) REFERENCES attendance_profiles(tenant_id, id)
);
CREATE INDEX idx_attendance_bindings_profile ON attendance_bindings(tenant_id, attendance_id);
CREATE TABLE agenda_attendance (
  tenant_id TEXT NOT NULL,
  attendance_id TEXT NOT NULL DEFAULT 'default',
  service_ids_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(service_ids_json) AND json_type(service_ids_json)='array'),
  delay_tolerance TEXT,
  allow_catalog_actions INTEGER NOT NULL DEFAULT 0 CHECK(allow_catalog_actions IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, attendance_id),
  FOREIGN KEY (tenant_id, attendance_id) REFERENCES attendance_profiles(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE store_attendance (
  tenant_id TEXT NOT NULL,
  attendance_id TEXT NOT NULL DEFAULT 'default',
  featured_products_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(featured_products_json) AND json_type(featured_products_json)='array'),
  allow_catalog_actions INTEGER NOT NULL DEFAULT 0 CHECK(allow_catalog_actions IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, attendance_id),
  FOREIGN KEY (tenant_id, attendance_id) REFERENCES attendance_profiles(tenant_id, id) ON DELETE CASCADE
);
-- [4. Rules & Attendance Simulation]
CREATE TABLE rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  steps_json TEXT NOT NULL CHECK(json_valid(steps_json) AND json_type(steps_json)='object' AND
    json_type(steps_json,'$.qualification_questions') IS 'array' AND
    coalesce(json_extract(steps_json,'$.attendance_mode') IN ('chat','local_agenda_with_room_link'),0)),
  behavior_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(behavior_json) AND json_type(behavior_json)='object'),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE consultive_attendance_rules (
  tenant_id TEXT NOT NULL,
  attendance_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  allow_catalog_actions INTEGER NOT NULL DEFAULT 0 CHECK(allow_catalog_actions IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, attendance_id),
  FOREIGN KEY (tenant_id, attendance_id) REFERENCES attendance_profiles(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, rule_id) REFERENCES rules(tenant_id, id)
);
CREATE INDEX idx_consultive_attendance_rule ON consultive_attendance_rules(tenant_id, rule_id);
-- [4. Rules & Attendance Simulation]
CREATE TABLE catalog_items (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  vertical TEXT NOT NULL DEFAULT 'agenda' CHECK(vertical IN ('agenda','consultive','store','orders','quotes')),
  kind TEXT NOT NULL DEFAULT 'service' CHECK(kind IN ('service','physical','digital')),
  name TEXT NOT NULL,
  category TEXT,
  note TEXT,
  photo_media_id TEXT,
  available INTEGER NOT NULL DEFAULT 1 CHECK(available IN (0,1)),
  price_cents INTEGER CHECK(price_cents IS NULL OR price_cents >= 0),
  currency TEXT CHECK(currency IS NULL OR currency IN ('BRL','USD','EUR')),
  price_type TEXT NOT NULL DEFAULT 'fixed' CHECK(price_type IN ('fixed','from','by_option','quote')),
  position INTEGER NOT NULL DEFAULT 0,
  suggestion_key TEXT,
  revision TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX idx_catalog_items_tenant_position ON catalog_items(tenant_id, position, id);
CREATE UNIQUE INDEX idx_catalog_items_suggestion_key
  ON catalog_items(tenant_id, suggestion_key)
  WHERE suggestion_key IS NOT NULL;
-- [5. Agenda & Schedules]
CREATE TABLE agenda_service_details (
  tenant_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  duration TEXT,
  modality TEXT CHECK(modality IS NULL OR modality IN ('presencial','online','ambos')),
  deposit_percent INTEGER NOT NULL DEFAULT 0 CHECK(deposit_percent BETWEEN 0 AND 100),
  payment_methods_json TEXT CHECK(payment_methods_json IS NULL OR (json_valid(payment_methods_json) AND json_type(payment_methods_json)='array')),
  payment_instructions TEXT,
  -- Retorno: depois de quantos dias chamar o cliente de novo (com o consentimento dele).
  return_after_days INTEGER CHECK(return_after_days IS NULL OR return_after_days BETWEEN 1 AND 730),
  PRIMARY KEY (tenant_id, item_id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES catalog_items(tenant_id, id) ON DELETE CASCADE
);
-- [4. Vertical Store]
CREATE TABLE store_product_details (
  tenant_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  checkout_url TEXT,
  no_checkout_url INTEGER NOT NULL DEFAULT 0 CHECK(no_checkout_url IN (0,1)),
  payment_instructions TEXT,
  fulfillment TEXT,
  PRIMARY KEY (tenant_id, item_id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES catalog_items(tenant_id, id) ON DELETE CASCADE
);
-- [4. Rules & Attendance Simulation]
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
-- [4. Rules & Attendance Simulation]
CREATE TABLE attendance_simulation_attempts (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL
);
-- [1. Account & Workspaces]
CREATE TABLE business_people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  roles_json TEXT NOT NULL DEFAULT '["resource","handoff"]' CHECK(json_valid(roles_json) AND json_type(roles_json)='array'),
  professional_registry TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_business_people_tenant ON business_people(tenant_id, active, position, id);
-- [5. Agenda & Schedules]
CREATE TABLE agenda_schedules (
  person_id INTEGER PRIMARY KEY REFERENCES business_people(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  working_days TEXT NOT NULL DEFAULT '[1,2,3,4,5]', -- 0=Dom .. 6=Sáb
  start_hour TEXT NOT NULL DEFAULT '08:00',
  end_hour TEXT NOT NULL DEFAULT '18:00',
  break_start TEXT DEFAULT '12:00',
  break_end TEXT DEFAULT '13:00',
  color TEXT NOT NULL DEFAULT '#10b981',
  catalog_scope_json TEXT,
  daily_hours_json TEXT
);
CREATE INDEX idx_agenda_schedules_tenant ON agenda_schedules(tenant_id, person_id);
-- [5. Agenda & Schedules]
CREATE TABLE appointment_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  professional_id INTEGER NOT NULL REFERENCES business_people(id),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- [6. CRM & Follow-up]
CREATE TABLE crm_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  revision TEXT NOT NULL DEFAULT '',
  lost_reasons_json TEXT NOT NULL DEFAULT '["Preço","Sem resposta","Fechou com concorrente","Fora do perfil","Outro"]'
);
-- [6. CRM & Follow-up]
CREATE TABLE crm_stages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('open','won','lost')),
  color TEXT NOT NULL,
  is_default_initial INTEGER NOT NULL DEFAULT 0 CHECK(is_default_initial IN (0,1)),
  is_system_booking INTEGER NOT NULL DEFAULT 0 CHECK(is_system_booking IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  is_system_qualifying INTEGER NOT NULL DEFAULT 0
    CHECK(is_system_qualifying IN (0,1) AND (is_system_qualifying=0 OR kind='open')),
  CHECK(kind='open' OR (is_default_initial=0 AND is_system_booking=0)),
  UNIQUE(tenant_id,slug)
);
-- [3. Channels & Conversations]
CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT,
  phone TEXT,
  whatsapp_bsuid TEXT,
  instagram_id TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  email TEXT
);
CREATE UNIQUE INDEX idx_contacts_tenant_phone ON contacts(tenant_id, phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX idx_contacts_tenant_bsuid ON contacts(tenant_id, whatsapp_bsuid) WHERE whatsapp_bsuid IS NOT NULL;
CREATE UNIQUE INDEX idx_contacts_tenant_instagram ON contacts(tenant_id, instagram_id) WHERE instagram_id IS NOT NULL;
CREATE TABLE contact_addresses (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  label TEXT,
  street TEXT NOT NULL,
  number TEXT,
  complement TEXT,
  neighborhood TEXT,
  city TEXT,
  postal_code TEXT,
  reference TEXT,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_contact_addresses_contact ON contact_addresses(tenant_id, contact_id);
-- [3. Channels & Conversations]
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  channel TEXT NOT NULL,
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id),
  external_contact_id TEXT NOT NULL,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  ai_paused INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), last_inbound_msg_id INTEGER, reply_scheduled_for INTEGER, handoff_reason TEXT, handoff_at TEXT, reply_epoch INTEGER NOT NULL DEFAULT 0, attribution_source TEXT, ad_source_id TEXT, ad_headline TEXT, ad_body TEXT, ad_source_url TEXT, ctwa_clid TEXT, attribution_campaign TEXT, attributed_at TEXT, tracking_inbound_seen INTEGER NOT NULL DEFAULT 1, tracking_text_seen INTEGER NOT NULL DEFAULT 1, crm_stage_id TEXT REFERENCES crm_stages(id), deal_value_cents INTEGER CHECK(deal_value_cents>=0), lost_reason TEXT, lost_notes TEXT, stage_updated_at TEXT, crm_entered_at TEXT, crm_ai_replied INTEGER NOT NULL DEFAULT 0, last_inbound_at TEXT, last_outbound_at TEXT, followup_anchor_msg_id INTEGER, followup_paused INTEGER NOT NULL DEFAULT 0 CHECK(followup_paused IN (0,1)), followup_opt_out INTEGER NOT NULL DEFAULT 0 CHECK(followup_opt_out IN (0,1)), followup_consent_at TEXT, followup_consent_source TEXT, followup_consent_by INTEGER REFERENCES users(id) ON DELETE SET NULL, followup_consent_waba_id TEXT, contact_username TEXT, returning_customer INTEGER NOT NULL DEFAULT 0
  CHECK (returning_customer IN (0, 1)),
  attendance_voice TEXT, crm_cycle_started_at TEXT, ai_resume_at TEXT, ai_auto_resumed_at TEXT,
  UNIQUE(tenant_id, channel, channel_account_id, external_contact_id)
);
-- [3. Channels & Conversations]
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  channel TEXT NOT NULL,
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  conversation_id TEXT REFERENCES conversations(id),
  external_contact_id TEXT,
  contact_name TEXT,
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  external_message_id TEXT,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'received',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  media_key TEXT,
  media_mime TEXT,
  media_type TEXT
, media_prepared INTEGER NOT NULL DEFAULT 1, media_lease_until INTEGER, media_lease_token TEXT, provider_received_at TEXT, followup_stop_requested INTEGER NOT NULL DEFAULT 0, message_origin TEXT NOT NULL DEFAULT 'live' CHECK (message_origin IN ('live','history','business_app')), reply_to_external_id TEXT,
  audio_unavailable INTEGER NOT NULL DEFAULT 0 CHECK (audio_unavailable IN (0,1)),
  inbound_image_count INTEGER NOT NULL DEFAULT 0 CHECK (inbound_image_count >= 0),
  ingested_at INTEGER NOT NULL DEFAULT 0,
  typing_requested INTEGER NOT NULL DEFAULT 0);
-- [3. Channels & Conversations]
CREATE TABLE message_attachments (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  media_key TEXT NOT NULL,
  media_mime TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('image','audio')),
  PRIMARY KEY (message_id,position)
);
-- [3. Channels & Conversations]
CREATE TABLE channel_reply_runs (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  trigger_message_id INTEGER NOT NULL,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  terminal INTEGER NOT NULL DEFAULT 0,
  reply_epoch INTEGER NOT NULL,
  delivery_json TEXT,
  confirmed_parts INTEGER NOT NULL DEFAULT 0,
  sending_part INTEGER,
  updated_at INTEGER NOT NULL, last_confirmed_at INTEGER,
  PRIMARY KEY (conversation_id, trigger_message_id)
);
-- [3. Channels & Conversations]
CREATE TABLE whatsapp_signup_attempts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intent TEXT NOT NULL DEFAULT 'add' CHECK(intent IN ('add','reconnect')),
  target_account_id INTEGER,
  expected_connection_version INTEGER,
  generation INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  token_enc TEXT,
  messaging_account_ids TEXT,
  phone_number_id TEXT,
  waba_id TEXT,
  is_on_biz_app INTEGER CHECK (is_on_biz_app IN (0,1)),
  subscribed INTEGER NOT NULL DEFAULT 0,
  registered INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(tenant_id,target_account_id) REFERENCES channel_accounts(tenant_id,id) ON DELETE CASCADE
);
-- [3. Channels & Conversations]
CREATE TABLE whatsapp_registration_pins (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  pin_enc TEXT NOT NULL,
  PRIMARY KEY (tenant_id,phone_number_id)
);
-- [3. Channels & Conversations]
CREATE TABLE whatsapp_pin_limits (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
-- [3. Channels & Conversations]
CREATE TABLE whatsapp_sync (
  channel_account_id INTEGER NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('history','smb_app_state_sync')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','requesting','syncing','complete','declined','failed','canceled')),
  requested_by INTEGER NOT NULL,
  deadline INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  request_id TEXT,
  progress INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id,channel_account_id,generation,kind),
  FOREIGN KEY(tenant_id,channel_account_id) REFERENCES channel_accounts(tenant_id,id)
);
-- [3. Channels & Conversations]
CREATE TABLE whatsapp_contacts (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  phone TEXT,
  name TEXT,
  username TEXT,
  updated_at INTEGER NOT NULL,
  removed INTEGER NOT NULL CHECK (removed IN (0,1)),
  bsuid TEXT,
  PRIMARY KEY (tenant_id,phone_number_id,contact_id)
);
-- [3. Channels & Conversations]
CREATE TABLE whatsapp_import_batches (
  object_key TEXT PRIMARY KEY,
  channel_account_id INTEGER NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  phone_number_id TEXT NOT NULL,
  waba_id TEXT NOT NULL,
  field TEXT NOT NULL CHECK (field IN ('history','smb_app_state_sync','smb_message_echoes')),
  position INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  FOREIGN KEY(tenant_id,channel_account_id) REFERENCES channel_accounts(tenant_id,id)
);
-- [3. Channels & Conversations]
CREATE TABLE whatsapp_history_media (
  channel_account_id INTEGER NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  media_id TEXT NOT NULL,
  media_type TEXT NOT NULL,
  caption TEXT,
  PRIMARY KEY (tenant_id,channel_account_id,generation,message_id),
  FOREIGN KEY(tenant_id,channel_account_id) REFERENCES channel_accounts(tenant_id,id)
);
-- [5. Agenda & Professionals]
-- Horários ocupados no Google de uma pessoa (person_id) ou da agenda geral do negócio (nulo),
-- por dia local. Só intervalos ["HH:MM","HH:MM"]: nunca título nem detalhes.
CREATE TABLE agenda_external_busy (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  person_id INTEGER REFERENCES business_people(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  intervals_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(intervals_json) AND json_type(intervals_json)='array'),
  fetched_at INTEGER NOT NULL
);
-- [5. Agenda & Professionals]
-- Agendamentos que mudaram num negócio ligado ao Google, anotados pelos gatilhos. Sem FK no
-- agendamento: a anotação precisa sobreviver a ele ser apagado.
CREATE TABLE agenda_calendar_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- [5. Agenda & Professionals]
CREATE TABLE appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  contact_phone TEXT,
  contact_name TEXT NOT NULL,
  service_name TEXT,
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('awaiting_payment','scheduled','confirmed','completed','no_show','canceled')),
  cancel_reason TEXT CHECK(cancel_reason IS NULL OR cancel_reason IN ('payment_expired')),
  notes TEXT,
  duration TEXT DEFAULT '30 min',
  confirmed_at TEXT,
  confirmed_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  professional_id INTEGER REFERENCES business_people(id),
  professional_name TEXT,
  ends_at TEXT,
  created_by_name TEXT,
  origin_conversation_id TEXT REFERENCES conversations(id),
  manual_channel_account_id INTEGER,
  confirmation_claim TEXT,
  checkin_claim TEXT,
  reminder_claim TEXT,
  origin_channel TEXT
, ai_reply_key TEXT, ai_confirmation_key TEXT, ai_rule_revision TEXT, service_id TEXT, payment_status TEXT CHECK(payment_status IN ('pending','deposit_paid','paid')),
  FOREIGN KEY(tenant_id,manual_channel_account_id) REFERENCES channel_accounts(tenant_id,id),
  CHECK(manual_channel_account_id IS NULL OR (origin_conversation_id IS NULL AND origin_channel IS NOT NULL)));
CREATE INDEX idx_appointments_contact_id ON appointments(tenant_id, contact_id) WHERE contact_id IS NOT NULL;
-- Retorno por serviço: "como foi?" no dia seguinte, consentimento e o aviso no prazo.
CREATE TABLE agenda_returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id INTEGER NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  service_id TEXT,
  service_name TEXT,
  due_on TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('checkin_due','checkin_sent','consented','declined','reminded','canceled')),
  checkin_sent_at TEXT,
  consented_at TEXT,
  reminded_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_agenda_returns_status ON agenda_returns(status, due_on);
CREATE INDEX idx_agenda_returns_conversation ON agenda_returns(tenant_id, conversation_id, status);
-- [6. CRM & Follow-up]
CREATE TABLE crm_tags (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#64748b',
  source TEXT NOT NULL CHECK(source IN ('manual','ai')),
  UNIQUE(tenant_id,name),
  UNIQUE(tenant_id,id)
);
-- [6. CRM & Follow-up]
CREATE TABLE conversation_tags (
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  tag_id TEXT NOT NULL,
  applied_by TEXT NOT NULL CHECK(applied_by IN ('ai','user')),
  PRIMARY KEY(conversation_id,tag_id),
  FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY(tenant_id,tag_id) REFERENCES crm_tags(tenant_id,id) ON DELETE CASCADE
);
-- [6. CRM & Follow-up]
CREATE TABLE conversation_conversions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  value_cents INTEGER NOT NULL CHECK(value_cents>0),
  notes TEXT NOT NULL,
  idempotency_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id,conversation_id,idempotency_key)
);
-- [6. Payments]
CREATE TABLE charges (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL CHECK(subject_type IN ('order','appointment','quote','reservation','product')),
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  amount_cents INTEGER CHECK(amount_cents IS NULL OR amount_cents > 0),
  method TEXT NOT NULL DEFAULT 'pix' CHECK(method IN ('pix','card_on_delivery','cash','link','provider')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','informed','confirmed','discarded','expired')),
  proof_media_id TEXT,
  proof_reference TEXT,
  proof_data_json TEXT,
  provider TEXT CHECK(provider IS NULL OR provider IN ('mercadopago')),
  provider_kind TEXT CHECK(provider_kind IS NULL OR provider_kind IN ('pix','link')),
  provider_ref TEXT,
  provider_url TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TEXT,
  provider_code TEXT
);
CREATE UNIQUE INDEX charges_informed_subject
  ON charges(tenant_id, conversation_id, subject_type, subject_id)
  WHERE status='informed';
CREATE INDEX charges_tenant_status ON charges(tenant_id, status, created_at, id);
CREATE INDEX idx_charges_proof_ref ON charges(tenant_id, proof_reference) WHERE proof_reference IS NOT NULL;
CREATE INDEX idx_charges_provider_due ON charges(expires_at) WHERE status='pending' AND provider IS NOT NULL;
CREATE TRIGGER crm_charge_new_cycle AFTER INSERT ON charges
WHEN NEW.status='informed' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL,
    crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_default_initial=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND kind='won');
END;
CREATE TRIGGER crm_charge_informed_new_cycle AFTER UPDATE OF status ON charges
WHEN NEW.status='informed' AND OLD.status<>'informed' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL,
    crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_default_initial=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND kind='won');
END;
-- [6. CRM & Follow-up]
CREATE TABLE followup_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 4),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  delay_minutes INTEGER NOT NULL CHECK(delay_minutes>=1),
  window_mode TEXT NOT NULL CHECK(window_mode IN ('within_24h','template_after_24h')),
  message_mode TEXT NOT NULL CHECK(message_mode IN ('fixed','ai_contextual','meta_template')),
  message_body TEXT,
  template_name TEXT,
  template_language TEXT,
  template_waba_id TEXT,
  template_params_json TEXT NOT NULL DEFAULT '[]',
  allowed_stage_ids_json TEXT NOT NULL DEFAULT '[]',
  active_hours_start TEXT NOT NULL,
  active_hours_end TEXT NOT NULL,
  active_days_json TEXT NOT NULL,
  UNIQUE(tenant_id,position),
  CHECK((window_mode='template_after_24h')=(message_mode='meta_template'))
);
-- [6. CRM & Follow-up]
CREATE TABLE followup_jobs (
  id TEXT PRIMARY KEY,
  channel_account_id INTEGER NOT NULL,
  connection_version INTEGER NOT NULL,
  ai_version INTEGER NOT NULL,
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  cycle_anchor_msg_id INTEGER NOT NULL,
  step_position INTEGER NOT NULL,
  scheduled_for INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','processing','sent','canceled','failed')),
  cancel_reason TEXT,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  sending_at INTEGER,
  stop_after_send INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  last_error TEXT,
  rendered_body TEXT,
  sent_message_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(conversation_id,cycle_anchor_msg_id,step_position),
  FOREIGN KEY(tenant_id,channel_account_id) REFERENCES channel_accounts(tenant_id,id),
  FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
-- [7. Tracking & Webhooks]
CREATE TABLE conversation_attributions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK(source_type IN ('meta_ctwa','text_rule','meta_instagram')),
  source_message_id TEXT NOT NULL,
  ad_source_id TEXT,
  ad_headline TEXT,
  ad_body TEXT,
  ad_source_url TEXT,
  ctwa_clid TEXT,
  source_label TEXT,
  campaign_label TEXT,
  raw_json TEXT,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(conversation_id,source_message_id)
);
-- [7. Tracking & Webhooks]
CREATE TABLE workspace_tracking_configs (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- Pixel próprio (opção avançada): recebe os avisos dos dois canais com a chave de quem o colou.
  meta_custom_dataset_id TEXT,
  meta_custom_token_enc TEXT,
  capi_events_json TEXT NOT NULL DEFAULT '{"lead_on_ad_message":true,"qualified_on_handoff":true,"schedule_on_appointment":false,"purchase_manual":true}',
  text_rules_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CONSTRAINT tracking_custom_pixel CHECK((meta_custom_dataset_id IS NULL)=(meta_custom_token_enc IS NULL))
);
CREATE TABLE connection_tracking_configs (
  tenant_id TEXT NOT NULL,
  channel_account_id INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  dataset_id TEXT,
  dataset_account TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  PRIMARY KEY(tenant_id,channel_account_id),
  FOREIGN KEY(tenant_id,channel_account_id) REFERENCES channel_accounts(tenant_id,id) ON DELETE CASCADE,
  CHECK((dataset_id IS NULL)=(dataset_account IS NULL))
);
-- [7. Tracking & Webhooks]
CREATE TABLE workspace_webhooks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret_enc TEXT,
  events_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- [7. Tracking & Webhooks]
CREATE TABLE integration_deliveries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('meta_capi','webhook')),
  target_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_id TEXT NOT NULL,
  conversation_id TEXT,
  payload_json TEXT NOT NULL,
  is_test INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  error_code TEXT,
  response_excerpt TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  channel_account_id INTEGER,
  connection_version INTEGER,
  FOREIGN KEY(tenant_id,channel_account_id) REFERENCES channel_accounts(tenant_id,id),
  CHECK(kind='webhook' OR (channel_account_id IS NOT NULL AND connection_version IS NOT NULL)),
  UNIQUE(tenant_id,kind,target_id,event_id)
);
-- [8. Platform Support]
CREATE TABLE support_threads (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, title TEXT);
-- [8. Platform Support]
CREATE TABLE support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id TEXT NOT NULL REFERENCES support_threads(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('user','assistant')),
  content TEXT NOT NULL,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- [8. Platform Support]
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
-- [8. Platform Support]
CREATE TABLE support_chat_attempts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL
);
-- [9. Shared Infrastructure]
CREATE TABLE maintenance_checkpoints (
  task_name TEXT PRIMARY KEY,
  last_run_at INTEGER NOT NULL,
  last_status TEXT NOT NULL CHECK(last_status IN ('ok','error'))
);

CREATE TABLE queue_dead_letters (
  queue_name TEXT NOT NULL CHECK(queue_name IN ('pazo-inbox-dlq','pazo-whatsapp-import-dlq')),
  message_id TEXT NOT NULL,
  channel TEXT CHECK(channel IN ('whatsapp','instagram')),
  job_kind TEXT NOT NULL CHECK(job_kind IN ('inbound','reply','import','unknown')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (queue_name, message_id)
);

CREATE INDEX idx_queue_dead_letters_created_at ON queue_dead_letters(created_at);
CREATE INDEX idx_queue_dead_letters_queue_created_at ON queue_dead_letters(queue_name, created_at);

-- [10. Integrations]
-- Estado de uso único de todo login OAuth do Pazo (canais e integrações). Só o hash do
-- state fica no banco; verificador PKCE e tokens pendentes ficam criptografados (enc:v1).
CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('instagram','mercadopago','google_calendar')),
  person_id INTEGER REFERENCES business_people(id) ON DELETE CASCADE,
  intent TEXT NOT NULL DEFAULT 'add' CHECK(intent IN ('add','reconnect')),
  target_account_id INTEGER,
  expected_connection_version INTEGER,
  code_verifier_enc TEXT,
  finish_origin TEXT,
  return_to TEXT,
  pending_tokens_enc TEXT,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  FOREIGN KEY(tenant_id,target_account_id) REFERENCES channel_accounts(tenant_id,id) ON DELETE CASCADE
);
-- [10. Integrations]
-- Ligação de um negócio (person_id nulo) ou de uma pessoa do negócio com um serviço de fora.
CREATE TABLE integration_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('mercadopago','google_calendar','shopify')),
  person_id INTEGER REFERENCES business_people(id) ON DELETE CASCADE,
  external_account_id TEXT NOT NULL,
  display_label TEXT,
  status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected','needs_reconnect','disconnected')),
  access_token_enc TEXT,
  refresh_token_enc TEXT,
  token_expires_at INTEGER,
  token_version INTEGER NOT NULL DEFAULT 1,
  scopes TEXT,
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(settings_json) AND json_type(settings_json)='object'),
  last_ok_at INTEGER,
  last_error_code TEXT,
  connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
-- [10. Integrations]
-- Todo aviso recebido de um serviço, gravado antes de tratar. Sem o corpo: o tratamento
-- reconsulta o serviço.
CREATE TABLE integration_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL CHECK(provider IN ('mercadopago','google_calendar','shopify')),
  external_event_id TEXT NOT NULL,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id INTEGER REFERENCES integration_connections(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  resource_id TEXT,
  received_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done','ignored','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  finished_at INTEGER,
  UNIQUE(provider, external_event_id)
);
-- [10. Integrations]
-- Chamadas de saída que precisam acontecer mesmo com o serviço fora do ar.
CREATE TABLE integration_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id INTEGER NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  subject_ref TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done','failed')),
  -- Pedido repetido enquanto a chamada corria: ela roda de novo ao terminar.
  rerun INTEGER NOT NULL DEFAULT 0 CHECK(rerun IN (0,1)),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
-- [10. Integrations]
-- Evento do Google de cada agendamento, por ligação. Sem FK no agendamento: apagar o
-- agendamento ainda precisa apagar o evento.
CREATE TABLE integration_calendar_events (
  connection_id INTEGER NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,
  appointment_id INTEGER NOT NULL,
  external_event_id TEXT NOT NULL,
  etag TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(connection_id, appointment_id)
);

-- ============================================================================
-- INDEXES
-- ============================================================================

-- --- 1. Account & Workspaces ---
CREATE UNIQUE INDEX idx_google_subject ON users(google_subject) WHERE google_subject IS NOT NULL;
CREATE INDEX idx_password_resets_active
  ON password_resets (email, used_at, expires_at);
CREATE INDEX idx_password_resets_token_hash
  ON password_resets (token_hash);
CREATE UNIQUE INDEX idx_stripe_subscription ON users(stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
CREATE INDEX idx_tenants_owner ON tenants(owner_user_id);
CREATE UNIQUE INDEX idx_tenants_slug ON tenants(slug);
CREATE INDEX idx_users_email ON users (email);
CREATE UNIQUE INDEX idx_users_slug ON users(slug);
CREATE INDEX idx_users_tenant ON users (tenant_id, active);
CREATE INDEX team_members_user ON team_members(user_id, team_id);
CREATE INDEX team_member_workspaces_ws ON team_member_workspaces(workspace_id, team_member_id);
CREATE INDEX team_invites_team ON team_invites(team_id, created_at);
CREATE INDEX tenants_owner_active ON tenants(owner_user_id,active);

-- --- 2. Billing & Plans ---
CREATE INDEX overview_usage_time ON plan_usage(tenant_id,metric,status,reserved_at);
CREATE INDEX billing_adjustments_transaction ON billing_adjustments(transaction_id);
CREATE INDEX idx_billing_payments_pi ON billing_payments(payment_intent_id) WHERE payment_intent_id IS NOT NULL;
CREATE INDEX idx_billing_payments_user ON billing_payments(user_id);
CREATE INDEX idx_checkout_intents_user ON checkout_intents(user_id);
CREATE UNIQUE INDEX idx_checkout_pending ON checkout_intents(tenant_id) WHERE status='pending';
CREATE UNIQUE INDEX idx_plan_change_open ON plan_changes(tenant_id) WHERE status IN ('prepared','applied');
CREATE INDEX idx_plan_changes_user ON plan_changes(user_id);
CREATE INDEX idx_plan_usage_month ON plan_usage(tenant_id,month,metric,status);
CREATE INDEX idx_plan_usage_user ON plan_usage(user_id, month, metric, status);
CREATE INDEX idx_stripe_inbox_due ON stripe_webhook_inbox(environment,status,next_attempt_at,lease_until);
CREATE UNIQUE INDEX plan_offer_cycle_price ON plan_offer_prices(environment,offer_id,cycle);
CREATE UNIQUE INDEX plan_offer_migration_open ON plan_offer_migrations(tenant_id)
 WHERE status IN ('notice_pending','offered','accepted','review','deferred');
CREATE UNIQUE INDEX plan_offer_published ON plan_offers(plan_id) WHERE published=1;
CREATE INDEX plan_usage_reserved_at ON plan_usage(tenant_id,metric,reserved_at);

-- --- 3. Channels & Conversations ---
CREATE INDEX overview_leads_entered ON conversations(tenant_id,unixepoch(crm_entered_at));
CREATE INDEX conversations_reply_due ON conversations(reply_scheduled_for)
WHERE reply_scheduled_for IS NOT NULL;
CREATE INDEX crm_cards ON conversations(tenant_id,crm_entered_at DESC,id);
CREATE UNIQUE INDEX crm_conversation_workspace ON conversations(tenant_id,id);
CREATE INDEX crm_conversations_stage ON conversations(tenant_id,crm_stage_id);
CREATE INDEX followup_unanswered ON messages(conversation_id) WHERE direction='in' AND status='received';
CREATE INDEX idx_channel_accounts_lookup ON channel_accounts(channel, external_account_id);
CREATE UNIQUE INDEX idx_channel_accounts_tenant_id ON channel_accounts(tenant_id, id);
CREATE UNIQUE INDEX idx_rules_tenant_id ON rules(tenant_id, id);
CREATE UNIQUE INDEX idx_connected_channel_account
  ON channel_accounts(channel,external_account_id) WHERE status='connected';
-- Busca rápida das contas de um negócio por canal e estado (múltiplas conexões permitidas no Lote 09).
CREATE INDEX idx_channel_accounts_workspace_channel_status
  ON channel_accounts(tenant_id, channel, status);
CREATE INDEX idx_conversations_tenant_channel ON conversations(tenant_id, channel, updated_at);
CREATE INDEX idx_instagram_recent_inbound ON messages(tenant_id, conversation_id, provider_received_at DESC)
  WHERE channel='instagram' AND direction='in' AND provider_received_at IS NOT NULL;
CREATE INDEX conversations_ai_resume ON conversations(ai_resume_at) WHERE ai_resume_at IS NOT NULL;
CREATE INDEX idx_messages_channel_conversation ON messages(tenant_id,channel,conversation_id,id);
CREATE UNIQUE INDEX idx_messages_account_external ON messages(channel_account_id,external_message_id) WHERE external_message_id IS NOT NULL;
CREATE INDEX idx_messages_tenant_id ON messages(tenant_id,id);
CREATE INDEX operational_alerts_due ON operational_alerts(next_attempt_at,lease_until) WHERE finished_at IS NULL;
CREATE UNIQUE INDEX whatsapp_signup_claim_phone ON whatsapp_signup_attempts(phone_number_id) WHERE waba_id IS NOT NULL;
CREATE INDEX whatsapp_signup_expiry ON whatsapp_signup_attempts(expires_at);
CREATE INDEX whatsapp_sync_pending ON whatsapp_sync(status,deadline);
CREATE INDEX whatsapp_import_batch_expiry ON whatsapp_import_batches(expires_at);
CREATE INDEX idx_messages_conversation_order ON messages(conversation_id,julianday(created_at),id);
CREATE INDEX conversations_contact ON conversations(tenant_id,contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX whatsapp_contact_bsuid ON whatsapp_contacts(tenant_id,phone_number_id,bsuid) WHERE bsuid IS NOT NULL;
CREATE INDEX idx_messages_business_app_echoes ON messages(conversation_id,created_at)
  WHERE message_origin='business_app' AND direction='out';

-- --- 4. Rules & Attendance Simulation ---
CREATE INDEX attendance_simulation_attempts_tenant ON attendance_simulation_attempts(tenant_id,at,user_id);
CREATE INDEX attendance_simulation_attempts_time ON attendance_simulation_attempts(at);
CREATE INDEX attendance_simulation_cleanup ON attendance_simulation_requests(updated_at);
CREATE INDEX attendance_simulation_pending ON attendance_simulation_requests(tenant_id,lease_until,user_id) WHERE status='pending';
CREATE INDEX rules_tenant ON rules(tenant_id);

-- --- 5. Agenda & Professionals ---
CREATE INDEX overview_appointments_confirmed ON appointments(tenant_id,confirmed_at) WHERE confirmed_at IS NOT NULL;
CREATE INDEX overview_appointments_created ON appointments(tenant_id,created_at);
CREATE UNIQUE INDEX appointments_ai_confirmation_key ON appointments(tenant_id, ai_confirmation_key)
WHERE ai_confirmation_key IS NOT NULL;
CREATE UNIQUE INDEX appointments_ai_reply_key ON appointments(tenant_id, ai_reply_key)
WHERE ai_reply_key IS NOT NULL;
CREATE INDEX idx_appointments_origin ON appointments(tenant_id,origin_conversation_id);
CREATE INDEX idx_appointments_tenant ON appointments(tenant_id,scheduled_at);
CREATE INDEX idx_blocks_tenant ON appointment_blocks(tenant_id,professional_id,starts_at);
CREATE UNIQUE INDEX idx_agenda_external_busy_day ON agenda_external_busy(tenant_id, ifnull(person_id, 0), day);
CREATE INDEX idx_integration_calendar_events_appointment ON integration_calendar_events(appointment_id);

-- --- 6. CRM & Follow-up ---
CREATE INDEX overview_conversions_created ON conversation_conversions(tenant_id,created_at);
CREATE INDEX conversation_conversions_recent ON conversation_conversions(tenant_id,conversation_id,created_at DESC,id DESC);
CREATE UNIQUE INDEX crm_stages_booking ON crm_stages(tenant_id) WHERE is_system_booking=1;
CREATE UNIQUE INDEX crm_stages_qualifying ON crm_stages(tenant_id) WHERE is_system_qualifying=1;
CREATE UNIQUE INDEX crm_stages_initial ON crm_stages(tenant_id) WHERE is_default_initial=1;
CREATE INDEX crm_stages_order ON crm_stages(tenant_id,position,id);
CREATE INDEX crm_tag_cards ON conversation_tags(tenant_id,tag_id,conversation_id);
CREATE INDEX followup_audit ON followup_jobs(tenant_id,updated_at DESC);
CREATE INDEX followup_conversation ON followup_jobs(conversation_id,status,scheduled_for);
CREATE INDEX followup_due ON followup_jobs(status,next_attempt_at,lease_until);
CREATE INDEX followup_retention ON followup_jobs(updated_at) WHERE status IN ('sent','canceled','failed');

-- --- 7. Tracking & Webhooks ---
CREATE UNIQUE INDEX conversation_attributions_click ON conversation_attributions(conversation_id,ctwa_clid)
  WHERE ctwa_clid IS NOT NULL;
CREATE INDEX conversation_attributions_history ON conversation_attributions(conversation_id,source_type,occurred_at);
CREATE INDEX integration_deliveries_due ON integration_deliveries(status,next_attempt_at);
CREATE INDEX integration_deliveries_history ON integration_deliveries(tenant_id,created_at DESC,id DESC);
CREATE INDEX integration_deliveries_retention ON integration_deliveries(completed_at) WHERE status IN ('sent','failed');
CREATE INDEX integration_deliveries_target ON integration_deliveries(tenant_id,kind,target_id,status);
CREATE INDEX workspace_webhooks_tenant ON workspace_webhooks(tenant_id);

-- --- 8. Platform Support ---
CREATE INDEX support_chat_attempts_time ON support_chat_attempts(at);
CREATE INDEX support_chat_attempts_user ON support_chat_attempts(user_id,at);
CREATE INDEX support_chat_pending ON support_chat_requests(user_id,lease_until) WHERE status='pending';
CREATE INDEX support_chat_requests_thread ON support_chat_requests(thread_id);
CREATE INDEX support_messages_thread ON support_messages(thread_id,id);
CREATE INDEX support_thread_retention ON support_threads(updated_at);
CREATE INDEX support_threads_user_activity ON support_threads(user_id,updated_at DESC,id DESC);

-- --- 10. Integrations ---
CREATE INDEX idx_oauth_states_expiry ON oauth_states(expires_at);
CREATE UNIQUE INDEX idx_integration_connection_owner
  ON integration_connections(tenant_id, provider, ifnull(person_id, 0));
CREATE INDEX idx_integration_connection_account
  ON integration_connections(provider, external_account_id);
CREATE INDEX idx_integration_events_due ON integration_events(status, next_attempt_at);
CREATE INDEX idx_integration_events_finished ON integration_events(finished_at) WHERE finished_at IS NOT NULL;
CREATE INDEX idx_integration_jobs_due ON integration_jobs(status, next_attempt_at);
CREATE UNIQUE INDEX idx_integration_jobs_pending_dedupe
  ON integration_jobs(dedupe_key) WHERE status='pending';
CREATE INDEX idx_integration_jobs_finished ON integration_jobs(finished_at) WHERE finished_at IS NOT NULL;
CREATE INDEX idx_integration_jobs_connection ON integration_jobs(connection_id);

-- ============================================================================
-- VIEWS
-- ============================================================================
CREATE VIEW attendance_assert(ok) AS SELECT NULL WHERE 0;
CREATE VIEW crm_assert(ok) AS SELECT NULL WHERE 0;
CREATE VIEW crm_effective_stages AS
SELECT c.id AS conversation_id,s.id AS stage_id,s.kind,s.is_default_initial FROM conversations c
JOIN crm_stages s ON s.tenant_id=c.tenant_id AND (s.id=c.crm_stage_id OR (c.crm_stage_id IS NULL AND s.is_default_initial=1));
CREATE VIEW crm_seed_stages(position,name,slug,kind,color) AS
SELECT 0,'Novo','new','open','#64748b' UNION ALL
SELECT 1,'Qualificando','qualifying','open','#2563eb' UNION ALL
SELECT 2,'Agendado','booked','open','#7c3aed' UNION ALL
SELECT 3,'Fechado','won','won','#15803d' UNION ALL
SELECT 4,'Perdido','lost','lost','#b91c1c';
CREATE VIEW crm_workspaces AS SELECT t.id FROM tenants t WHERE t.active=1
  AND (t.vertical='consultive' OR EXISTS (SELECT 1 FROM business_addons a WHERE a.tenant_id=t.id AND a.addon='crm'));
CREATE VIEW tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json,capi_event,capi_flag,requires_click)
AS SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE 0;
CREATE VIEW tracking_inbound(id,tenant_id,conversation_id,message_id,occurred_at,is_text,referral_json,rule_json,rules_version)
AS SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE 0;
CREATE VIEW tracking_workspaces AS
SELECT t.id FROM tenants t
WHERE t.active=1 AND EXISTS (SELECT 1 FROM business_addons a WHERE a.tenant_id=t.id AND a.addon='tracking');
-- Uma linha por número conectado. Gerações só são comparáveis dentro da mesma conta.
CREATE VIEW whatsapp_accounts AS
SELECT id AS account_id,tenant_id,external_account_id AS phone_number_id,waba_id,access_token_enc,
  username AS display_phone,display_name AS verified_name,connected_at,diagnosed_at,connection_mode,
  registration_pin_enc,connection_version AS generation,health_status,health_error,health_updated_at,
  health_failures,alert_sent_at,ai_enabled,ai_version
FROM channel_accounts WHERE channel='whatsapp' AND status='connected';

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- --- 1. Account & Workspaces ---
CREATE TRIGGER crm_seed_workspace AFTER INSERT ON tenants
BEGIN
  INSERT INTO crm_stages(id,tenant_id,name,slug,position,kind,color,is_default_initial,is_system_qualifying,is_system_booking)
  SELECT lower(hex(randomblob(16))),NEW.id,name,slug,position,kind,color,position=0,position=1,position=2 FROM crm_seed_stages;
  INSERT INTO crm_settings(tenant_id) VALUES(NEW.id);
END;
CREATE TRIGGER followup_workspace_guard AFTER UPDATE OF active ON tenants
WHEN NEW.active<>1
  OR NOT EXISTS (SELECT 1 FROM whatsapp_accounts w WHERE w.tenant_id=NEW.id AND w.ai_enabled=1)
BEGIN
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
    cancel_reason='workspace_paused',
    stop_after_send=1,updated_at=unixepoch('now')*1000
  WHERE tenant_id=NEW.id AND status IN ('pending','processing');
END;
CREATE TRIGGER followup_addon_removed AFTER DELETE ON business_addons
WHEN OLD.addon='followup'
BEGIN
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
    cancel_reason='module_disabled',
    stop_after_send=1,updated_at=unixepoch('now')*1000
  WHERE tenant_id=OLD.tenant_id AND status IN ('pending','processing');
END;
CREATE TRIGGER tracking_workspace_disabled AFTER UPDATE OF active ON tenants
WHEN NEW.active<>1
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='WORKSPACE_DISABLED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=NEW.id AND status='pending';
END;
CREATE TRIGGER tracking_addon_added AFTER INSERT ON business_addons
WHEN NEW.addon='tracking'
BEGIN
  INSERT OR IGNORE INTO workspace_tracking_configs(tenant_id) VALUES(NEW.tenant_id);
END;
CREATE TRIGGER tracking_addon_removed AFTER DELETE ON business_addons
WHEN OLD.addon='tracking'
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='WORKSPACE_DISABLED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=OLD.tenant_id AND status='pending';
END;
-- --- 2. Billing & Plans ---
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

  SELECT CASE WHEN NEW.metric='responses' AND NEW.amount + COALESCE((
    SELECT SUM(pu.amount) FROM plan_usage pu
    WHERE pu.tenant_id=NEW.tenant_id AND pu.metric='responses' AND pu.status!='released'
      AND ((NEW.grace_limit IS NULL AND
        (pu.month IN (COALESCE(NEW.base_month,NEW.month),NEW.carry_month)
        OR (length(pu.month)=7 AND pu.reserved_at>=COALESCE(NEW.base_month,NEW.month))))
        OR pu.reserved_at>=NEW.grace_from)
  ),0) > (SELECT monthly_responses_limit FROM tenants WHERE id=NEW.tenant_id)
    THEN RAISE(ABORT,'WORKSPACE_PLAN_LIMIT') END;
END;

-- --- 3. Channels & Conversations ---
CREATE TRIGGER crm_record_inbound AFTER INSERT ON messages
WHEN NEW.message_origin<>'history' AND NEW.direction='in' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE conversations SET crm_entered_at=coalesce(crm_entered_at,NEW.provider_received_at,NEW.created_at),
    crm_stage_id=coalesce(crm_stage_id,(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_default_initial=1
      AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id))),
    stage_updated_at=CASE WHEN crm_stage_id IS NULL AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
      THEN NEW.created_at ELSE stage_updated_at END,
    followup_anchor_msg_id=CASE WHEN NEW.channel='whatsapp' AND NEW.provider_received_at IS NOT NULL
      AND (last_inbound_at IS NULL OR julianday(NEW.provider_received_at)>julianday(last_inbound_at)
        OR (followup_anchor_msg_id IS NOT NULL AND julianday(NEW.provider_received_at)=julianday(last_inbound_at))) THEN NEW.id ELSE NULL END,
    last_inbound_at=CASE WHEN NEW.provider_received_at IS NOT NULL
      AND (last_inbound_at IS NULL OR julianday(NEW.provider_received_at)>=julianday(last_inbound_at))
      THEN NEW.provider_received_at ELSE last_inbound_at END,
    followup_opt_out=CASE WHEN NEW.followup_stop_requested=1 THEN 1 ELSE followup_opt_out END
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id;
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
    cancel_reason=CASE WHEN NEW.followup_stop_requested=1 THEN 'opt_out' ELSE 'contact_replied' END,
    stop_after_send=1,updated_at=unixepoch('now')*1000
  WHERE conversation_id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND status IN ('pending','processing');
END;
CREATE TRIGGER crm_reopen_lost_on_inbound AFTER INSERT ON messages
WHEN NEW.message_origin<>'history' AND NEW.direction='in' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL,
    crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_default_initial=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND kind='lost')
    AND julianday(coalesce(NEW.provider_received_at,NEW.created_at))>=julianday(coalesce(stage_updated_at,''));
END;
CREATE TRIGGER crm_record_outbound AFTER INSERT ON messages
WHEN NEW.message_origin<>'history' AND NEW.direction='out' AND NEW.conversation_id IS NOT NULL AND NEW.external_message_id IS NOT NULL
  AND NEW.external_message_id NOT GLOB 'human_*'
BEGIN
  UPDATE conversations SET last_outbound_at=NEW.created_at WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND (last_outbound_at IS NULL OR julianday(NEW.created_at)>=julianday(last_outbound_at));
END;
CREATE TRIGGER channel_cancel_reply_on_business_app_echo AFTER INSERT ON messages
WHEN NEW.message_origin='business_app' AND NEW.direction='out' AND NEW.conversation_id IS NOT NULL
BEGIN
  UPDATE plan_usage SET status='released'
  WHERE tenant_id=NEW.tenant_id AND status='reserved' AND EXISTS (
    SELECT 1 FROM channel_reply_runs r JOIN messages m ON m.id=r.trigger_message_id
    WHERE r.conversation_id=NEW.conversation_id AND r.terminal=0 AND r.sending_part IS NULL
      AND m.conversation_id=NEW.conversation_id AND m.tenant_id=NEW.tenant_id
      AND m.channel_account_id=NEW.channel_account_id AND m.channel=NEW.channel AND m.direction='in' AND m.status='received'
      AND (m.external_message_id=NEW.reply_to_external_id OR (NEW.reply_to_external_id IS NULL
        AND julianday(m.provider_received_at)<julianday(NEW.created_at)))
      AND (request_id='reply:'||r.conversation_id||':'||r.trigger_message_id
        OR (metric='images' AND instr(request_id,'reply:'||r.conversation_id||':'||r.trigger_message_id||':image:')=1))
  );
  UPDATE channel_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,
    delivery_json=CASE WHEN confirmed_parts>0 AND json_type(delivery_json,'$.meetingOffer')='object'
      THEN json_object('meetingOffer',json_extract(delivery_json,'$.meetingOffer')) END,
    updated_at=unixepoch()*1000
  WHERE conversation_id=NEW.conversation_id AND terminal=0 AND sending_part IS NULL
    AND trigger_message_id IN (
      SELECT id FROM messages WHERE conversation_id=NEW.conversation_id AND tenant_id=NEW.tenant_id
        AND channel_account_id=NEW.channel_account_id AND channel=NEW.channel AND direction='in' AND status='received'
        AND (external_message_id=NEW.reply_to_external_id OR (NEW.reply_to_external_id IS NULL
          AND julianday(provider_received_at)<julianday(NEW.created_at))));
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id AND channel_account_id=NEW.channel_account_id AND channel=NEW.channel AND reply_scheduled_for IS NOT NULL
    AND EXISTS (SELECT 1 FROM messages m WHERE m.id=last_inbound_msg_id AND m.status='received'
      AND (m.external_message_id=NEW.reply_to_external_id OR (NEW.reply_to_external_id IS NULL
        AND julianday(m.provider_received_at)<julianday(NEW.created_at))));
  UPDATE messages SET status='answered'
  WHERE conversation_id=NEW.conversation_id AND tenant_id=NEW.tenant_id AND channel_account_id=NEW.channel_account_id AND channel=NEW.channel AND direction='in' AND status='received'
    AND (external_message_id=NEW.reply_to_external_id OR (NEW.reply_to_external_id IS NULL
      AND julianday(provider_received_at)<julianday(NEW.created_at)));
END;
CREATE TRIGGER crm_stage_workspace_insert BEFORE INSERT ON conversations
WHEN NEW.crm_stage_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm_stages WHERE id=NEW.crm_stage_id AND tenant_id=NEW.tenant_id)
BEGIN SELECT RAISE(ABORT,'CRM_STAGE_WORKSPACE'); END;
CREATE TRIGGER crm_stage_workspace_update BEFORE UPDATE OF crm_stage_id,tenant_id ON conversations
WHEN NEW.crm_stage_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM crm_stages WHERE id=NEW.crm_stage_id AND tenant_id=NEW.tenant_id)
BEGIN SELECT RAISE(ABORT,'CRM_STAGE_WORKSPACE'); END;
CREATE TRIGGER followup_conversation_guard AFTER UPDATE OF ai_paused,followup_paused,followup_opt_out,crm_stage_id,followup_consent_at ON conversations
BEGIN
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
    stop_after_send=1,updated_at=unixepoch('now')*1000,
    cancel_reason=CASE WHEN NEW.followup_opt_out=1 THEN 'opt_out' WHEN NEW.ai_paused=1 THEN 'ai_paused'
      WHEN NEW.followup_paused=1 THEN 'followup_paused' WHEN NEW.followup_consent_at IS NULL THEN 'consent_missing'
      ELSE 'stage_ineligible' END
  WHERE tenant_id=NEW.tenant_id AND conversation_id=NEW.id AND status IN ('pending','processing')
    AND (NEW.ai_paused=1 OR NEW.followup_paused=1 OR NEW.followup_opt_out=1 OR NEW.followup_consent_at IS NULL
      OR NOT EXISTS (SELECT 1 FROM crm_effective_stages s JOIN followup_rules r ON r.id=followup_jobs.rule_id
        WHERE s.conversation_id=NEW.id AND s.kind='open'
          AND (json_array_length(r.allowed_stage_ids_json)=0 OR s.stage_id IN (SELECT value FROM json_each(r.allowed_stage_ids_json)))));
END;
-- Garante o perfil de atendimento padrão ('default') em todo negócio criado.
CREATE TRIGGER attendance_default_profile AFTER INSERT ON tenants
BEGIN
  INSERT OR IGNORE INTO attendance_profiles(tenant_id, id, name, is_default)
  VALUES (NEW.id, 'default', 'Principal', 1);
END;
CREATE TRIGGER channel_cancel_paused_replies AFTER UPDATE OF status,ai_enabled ON channel_accounts
WHEN (OLD.ai_enabled=1 AND NEW.ai_enabled=0)
  OR (OLD.ai_enabled=0 AND OLD.status='connected' AND NEW.status<>'connected') BEGIN
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
    WHERE channel_account_id=OLD.id AND reply_scheduled_for IS NOT NULL;
  UPDATE messages SET status='answered'
    WHERE direction='in' AND status='received'
      AND conversation_id IN (SELECT id FROM conversations WHERE channel_account_id=OLD.id);
  UPDATE plan_usage SET status='released'
    WHERE tenant_id=OLD.tenant_id AND status='reserved' AND EXISTS (
      SELECT 1
      FROM channel_reply_runs r JOIN conversations c ON c.id=r.conversation_id
      WHERE c.channel_account_id=OLD.id AND r.terminal=0 AND r.sending_part IS NULL
        AND (request_id='reply:'||r.conversation_id||':'||r.trigger_message_id
          OR (metric='images' AND instr(request_id,'reply:'||r.conversation_id||':'||r.trigger_message_id||':image:')=1))
    );
  UPDATE channel_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,delivery_json=NULL
    WHERE terminal=0 AND sending_part IS NULL AND conversation_id IN (
      SELECT id FROM conversations WHERE channel_account_id=OLD.id);
END;
CREATE TRIGGER channel_revoke_ai_connection AFTER UPDATE OF status,connection_version,waba_id,health_status ON channel_accounts
WHEN NEW.connection_version<>OLD.connection_version OR NEW.waba_id IS NOT OLD.waba_id
  OR (OLD.status='connected' AND NEW.status<>'connected')
  OR (OLD.health_status<>'disconnected' AND NEW.health_status='disconnected')
BEGIN
  UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1 WHERE id=NEW.id;
END;
CREATE TRIGGER followup_whatsapp_account_guard AFTER UPDATE OF ai_enabled,ai_version,connection_version,status,waba_id ON channel_accounts
WHEN OLD.channel='whatsapp' AND OLD.status='connected'
  AND (NEW.ai_enabled<>1 OR NEW.ai_version<>OLD.ai_version OR NEW.connection_version<>OLD.connection_version OR NEW.status<>'connected' OR NEW.waba_id IS NOT OLD.waba_id)
BEGIN
  UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END, cancel_reason=CASE
    WHEN NEW.status<>'connected' OR NEW.connection_version<>OLD.connection_version OR NEW.waba_id IS NOT OLD.waba_id THEN 'account_changed' ELSE 'workspace_paused' END,
    stop_after_send=1,updated_at=unixepoch('now')*1000
  WHERE tenant_id=NEW.tenant_id AND channel_account_id=NEW.id AND status IN ('pending','processing');
END;
CREATE TRIGGER channel_health_alert AFTER UPDATE OF health_status ON channel_accounts
WHEN OLD.health_status<>'disconnected' AND NEW.health_status='disconnected' AND NEW.status='connected'
BEGIN
  INSERT INTO operational_alerts(id,tenant_id,channel_account_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,channel,kind)
  SELECT lower(hex(randomblob(16))),t.id,NEW.id,u.email,t.name,coalesce(t.slug,t.id),coalesce(u.slug,''),
    coalesce(NEW.health_updated_at,datetime('now')),NEW.channel,'channel_health'
  FROM tenants t JOIN users u ON u.id=t.owner_user_id AND u.active=1 WHERE t.id=NEW.tenant_id AND t.active=1;
END;

-- --- 4. Rules & Attendance Simulation ---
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

-- --- 5. Agenda & Schedules ---
CREATE TRIGGER appointment_insert_guard BEFORE INSERT ON appointments
WHEN NEW.status!='canceled' BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND status!='canceled'
    AND professional_id=NEW.professional_id
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;
CREATE TRIGGER appointment_professional_required_on_insert BEFORE INSERT ON appointments
WHEN NOT EXISTS (
  SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id
) BEGIN
  SELECT RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED');
END;
CREATE TRIGGER appointment_professional_required_on_update BEFORE UPDATE OF professional_id ON appointments
WHEN NOT EXISTS (
  SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id
) BEGIN
  SELECT RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED');
END;
CREATE TRIGGER appointment_update_guard BEFORE UPDATE ON appointments
WHEN NEW.status!='canceled' AND (NEW.scheduled_at IS NOT OLD.scheduled_at OR NEW.ends_at IS NOT OLD.ends_at
  OR NEW.professional_id IS NOT OLD.professional_id OR OLD.status='canceled') BEGIN
  SELECT CASE WHEN NEW.ends_at IS NULL OR NEW.ends_at<=NEW.scheduled_at OR NOT EXISTS(
    SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'VALID_APPOINTMENT_REQUIRED') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointments WHERE tenant_id=NEW.tenant_id AND id!=NEW.id AND status!='canceled'
    AND professional_id=NEW.professional_id
    AND scheduled_at<NEW.ends_at AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>NEW.scheduled_at)
    THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM appointment_blocks WHERE tenant_id=NEW.tenant_id AND professional_id=NEW.professional_id
    AND starts_at<NEW.ends_at AND ends_at>NEW.scheduled_at) THEN RAISE(ABORT,'APPOINTMENT_CONFLICT') END;
END;
-- Anota o agendamento que mudou para o Google, só em negócio ligado a ele.
CREATE TRIGGER appointment_calendar_change_on_insert AFTER INSERT ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=NEW.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(NEW.tenant_id,NEW.id);
END;
CREATE TRIGGER appointment_calendar_change_on_update AFTER UPDATE OF scheduled_at,ends_at,duration,status,professional_id,professional_name,service_name,contact_name ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=NEW.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(NEW.tenant_id,NEW.id);
END;
CREATE TRIGGER appointment_calendar_change_on_delete AFTER DELETE ON appointments
WHEN EXISTS (SELECT 1 FROM integration_connections WHERE tenant_id=OLD.tenant_id AND provider='google_calendar' AND status!='disconnected') BEGIN
  INSERT INTO agenda_calendar_changes(tenant_id,appointment_id) VALUES(OLD.tenant_id,OLD.id);
END;
CREATE TRIGGER block_professional_guard BEFORE INSERT ON appointment_blocks BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM business_people WHERE id=NEW.professional_id AND tenant_id=NEW.tenant_id AND active=1)
    THEN RAISE(ABORT,'BLOCK_PROFESSIONAL_INVALID') END;
END;
CREATE TRIGGER crm_booking_stage AFTER INSERT ON appointments
WHEN NEW.origin_conversation_id IS NOT NULL AND NEW.status<>'canceled'
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL
  WHERE id=NEW.origin_conversation_id AND tenant_id=NEW.tenant_id AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.origin_conversation_id AND kind IN ('won','lost'));
  UPDATE conversations SET crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.origin_conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND crm_stage_id IS NOT (SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1)
    AND EXISTS (SELECT 1 FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_booking=1);
END;
CREATE TRIGGER agenda_schedule_added AFTER INSERT ON agenda_schedules BEGIN
  UPDATE agenda_config SET agenda_ready_at=NULL WHERE tenant_id=NEW.tenant_id;
END;
CREATE TRIGGER agenda_schedule_removed AFTER DELETE ON agenda_schedules BEGIN
  UPDATE agenda_config SET agenda_ready_at=NULL WHERE tenant_id=OLD.tenant_id;
END;
CREATE TRIGGER agenda_schedule_changed AFTER UPDATE OF working_days,start_hour,end_hour,break_start,break_end,daily_hours_json,catalog_scope_json ON agenda_schedules BEGIN
  UPDATE agenda_config SET agenda_ready_at=NULL WHERE tenant_id=NEW.tenant_id;
END;
CREATE TRIGGER business_person_active_changed AFTER UPDATE OF active ON business_people
WHEN NEW.active IS NOT OLD.active BEGIN
  UPDATE agenda_config SET agenda_ready_at=NULL WHERE tenant_id=NEW.tenant_id;
END;
CREATE TRIGGER tracking_appointment_confirmed AFTER UPDATE OF confirmed_at ON appointments
WHEN OLD.confirmed_at IS NULL AND OLD.status<>'confirmed' AND NEW.confirmed_at IS NOT NULL AND NEW.status='confirmed'
BEGIN
  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json)
  VALUES(NEW.tenant_id,NEW.origin_conversation_id,'appointment:'||NEW.id||':confirmed',
    strftime('%Y-%m-%dT%H:%M:%SZ',NEW.confirmed_at),'appointment.confirmed',
    json_object('appointment_id',NEW.id,'scheduled_at',NEW.scheduled_at,'status',NEW.status));
END;
CREATE TRIGGER tracking_appointment_created AFTER INSERT ON appointments
BEGIN
  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json,capi_event,capi_flag)
  VALUES(NEW.tenant_id,NEW.origin_conversation_id,'appointment:'||NEW.id||':created',
    strftime('%Y-%m-%dT%H:%M:%SZ',NEW.created_at),'appointment.created',
    json_object('appointment_id',NEW.id,'scheduled_at',NEW.scheduled_at,'status',NEW.status),'LeadSubmitted','schedule_on_appointment');

  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json)
  SELECT NEW.tenant_id,NEW.origin_conversation_id,'appointment:'||NEW.id||':confirmed',
    strftime('%Y-%m-%dT%H:%M:%SZ',coalesce(NEW.confirmed_at,NEW.created_at)),'appointment.confirmed',
    json_object('appointment_id',NEW.id,'scheduled_at',NEW.scheduled_at,'status',NEW.status)
  WHERE NEW.status='confirmed';
END;

-- --- 6. CRM & Follow-up ---
CREATE TRIGGER crm_sale_stage AFTER INSERT ON conversation_conversions
BEGIN
  UPDATE conversations SET deal_value_cents=(SELECT sum(v.value_cents) FROM conversation_conversions v
      WHERE v.tenant_id=NEW.tenant_id AND v.conversation_id=NEW.conversation_id
        AND v.created_at>=coalesce(crm_cycle_started_at,'')),
    crm_stage_id=CASE WHEN (SELECT kind FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id)='open'
      THEN (SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND kind='won' ORDER BY position,id LIMIT 1) ELSE crm_stage_id END,
    stage_updated_at=CASE WHEN (SELECT kind FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id)='open'
      THEN NEW.created_at ELSE stage_updated_at END
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id);
END;
CREATE TRIGGER tracking_conversion_recorded AFTER INSERT ON conversation_conversions
BEGIN
  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,data_json,capi_event,capi_flag)
  VALUES(NEW.tenant_id,NEW.conversation_id,'conversion:'||NEW.id,strftime('%Y-%m-%dT%H:%M:%SZ',NEW.created_at),
    'conversion.recorded',json_object('conversion_id',NEW.id,'value',NEW.value_cents/100.0,'currency','BRL','value_cents',NEW.value_cents),
    'Purchase','purchase_manual');
END;

-- --- 7. Tracking & Webhooks ---
CREATE TRIGGER tracking_capi_channel_disabled
AFTER UPDATE OF enabled ON connection_tracking_configs
WHEN OLD.enabled=1 AND NEW.enabled=0
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='DESTINATION_CHANGED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=NEW.tenant_id AND channel_account_id=NEW.channel_account_id AND kind='meta_capi' AND status='pending';
END;
CREATE TRIGGER tracking_custom_pixel_changed AFTER UPDATE OF meta_custom_dataset_id,meta_custom_token_enc ON workspace_tracking_configs
WHEN NEW.meta_custom_dataset_id IS NOT OLD.meta_custom_dataset_id OR NEW.meta_custom_token_enc IS NOT OLD.meta_custom_token_enc
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='DESTINATION_CHANGED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=OLD.tenant_id AND kind='meta_capi' AND status='pending';
END;
CREATE TRIGGER tracking_capi_disconnected AFTER UPDATE OF status,access_token_enc,connection_version,waba_id,external_account_id ON channel_accounts
WHEN OLD.status='connected' AND (NEW.status<>'connected' OR NEW.access_token_enc IS NOT OLD.access_token_enc
  OR NEW.connection_version<>OLD.connection_version OR NEW.waba_id IS NOT OLD.waba_id OR NEW.external_account_id<>OLD.external_account_id)
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='DESTINATION_CHANGED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=OLD.tenant_id AND channel_account_id=OLD.id AND kind='meta_capi' AND status='pending';
END;
CREATE TRIGGER tracking_webhook_destination_changed AFTER UPDATE OF url,active ON workspace_webhooks
WHEN OLD.url<>NEW.url OR (OLD.active=1 AND NEW.active=0)
BEGIN
  UPDATE integration_deliveries SET status='failed',error_code='DESTINATION_CHANGED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
  WHERE tenant_id=NEW.tenant_id AND kind='webhook' AND target_id=NEW.id AND status='pending';
END;
CREATE TRIGGER workspace_webhooks_limit BEFORE INSERT ON workspace_webhooks
WHEN (SELECT count(*) FROM workspace_webhooks WHERE tenant_id=NEW.tenant_id)>=5
BEGIN
  SELECT RAISE(ABORT,'WORKSPACE_WEBHOOK_LIMIT');
END;

-- --- 8. Platform Support ---
CREATE TRIGGER support_chat_answered AFTER UPDATE OF status ON support_chat_requests
WHEN NEW.status='completed' AND OLD.status='pending' BEGIN
  INSERT INTO support_messages(thread_id,role,content,request_id)
    VALUES(NEW.thread_id,'assistant',NEW.reply,NEW.request_id);
  UPDATE support_chat_requests SET reply=NULL WHERE rowid=NEW.rowid;
END;
CREATE TRIGGER support_chat_attempt_limit BEFORE INSERT ON support_chat_attempts BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM support_chat_requests
    WHERE user_id=NEW.user_id AND status='pending' AND lease_until>NEW.at)
    THEN RAISE(ABORT,'SUPPORT_BUSY') END;
  SELECT CASE WHEN (SELECT COUNT(*) FROM support_chat_attempts WHERE user_id=NEW.user_id AND at>NEW.at-60000)>=12
    THEN RAISE(ABORT,'SUPPORT_RATE_LIMIT') END;
END;
CREATE TRIGGER support_chat_inserted AFTER INSERT ON support_chat_requests BEGIN
  INSERT INTO support_messages(thread_id,role,content,request_id)
    VALUES(NEW.thread_id,'user',NEW.message,NEW.request_id);
  UPDATE support_chat_requests SET message=NULL WHERE rowid=NEW.rowid;
END;
CREATE TRIGGER support_chat_reserve BEFORE INSERT ON support_chat_requests
WHEN NOT EXISTS(SELECT 1 FROM support_chat_requests WHERE user_id=NEW.user_id AND request_id=NEW.request_id) BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM support_threads th JOIN users u ON u.id=th.user_id
    WHERE th.id=NEW.thread_id AND th.user_id=NEW.user_id AND u.active=1
      AND th.updated_at>strftime('%Y-%m-%dT%H:%M:%fZ',NEW.updated_at/1000.0,'unixepoch','-365 days'))
    THEN RAISE(ABORT,'SUPPORT_THREAD_CHANGED') END;
  INSERT INTO support_chat_attempts(user_id,at) VALUES(NEW.user_id,NEW.updated_at);
END;
CREATE TRIGGER support_chat_retry BEFORE UPDATE OF lease ON support_chat_requests
WHEN NEW.status='pending' BEGIN
  INSERT INTO support_chat_attempts(user_id,at) VALUES(NEW.user_id,NEW.updated_at);
END;
CREATE TRIGGER support_message_activity AFTER INSERT ON support_messages BEGIN
  UPDATE support_threads SET updated_at=NEW.created_at WHERE id=NEW.thread_id;
END;

-- --- Other Triggers ---
CREATE TRIGGER attendance_assert_edit INSTEAD OF INSERT ON attendance_assert WHEN NEW.ok IS NOT 1
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_EDIT_CONFLICT'); END;
CREATE TRIGGER crm_assert_edit INSTEAD OF INSERT ON crm_assert WHEN NEW.ok IS NOT 1
BEGIN SELECT RAISE(ABORT,'CRM_EDIT_CONFLICT'); END;
CREATE TRIGGER tracking_capture_inbound INSTEAD OF INSERT ON tracking_inbound
BEGIN
  SELECT CASE WHEN NEW.is_text=1 AND NEW.referral_json IS NULL AND EXISTS (
    SELECT 1 FROM conversations c JOIN tracking_workspaces t ON t.id=c.tenant_id
    LEFT JOIN workspace_tracking_configs cfg ON cfg.tenant_id=t.id
    WHERE c.id=NEW.conversation_id AND (c.tracking_text_seen=0 OR (c.channel='instagram' AND c.attribution_source IS NULL))
      AND c.ctwa_clid IS NULL AND c.attribution_source IS NOT 'meta_instagram'
      AND coalesce(cfg.text_rules_json,'[]') IS NOT NEW.rules_version
  ) THEN RAISE(ABORT,'TRACKING_RULES_CHANGED') END;

  INSERT OR IGNORE INTO conversation_attributions(id,tenant_id,conversation_id,source_type,source_message_id,
    ad_source_id,ad_headline,ad_body,ad_source_url,ctwa_clid,source_label,campaign_label,raw_json,occurred_at)
  SELECT NEW.id,t.id,c.id,CASE WHEN NEW.referral_json IS NULL THEN 'text_rule'
    WHEN c.channel='instagram' THEN 'meta_instagram' ELSE 'meta_ctwa' END,NEW.message_id,
    json_extract(NEW.referral_json,'$.source_id'),json_extract(NEW.referral_json,'$.headline'),
    json_extract(NEW.referral_json,'$.body'),json_extract(NEW.referral_json,'$.source_url'),json_extract(NEW.referral_json,'$.ctwa_clid'),
    json_extract(NEW.rule_json,'$.sourceLabel'),json_extract(NEW.rule_json,'$.campaignLabel'),NEW.referral_json,NEW.occurred_at
  FROM conversations c JOIN tracking_workspaces t ON t.id=c.tenant_id
  WHERE c.id=NEW.conversation_id AND t.id=NEW.tenant_id
    AND (NEW.referral_json IS NOT NULL OR (NEW.is_text=1 AND NEW.rule_json IS NOT NULL
      AND (c.tracking_text_seen=0 OR (c.channel='instagram' AND c.attribution_source IS NULL))
      AND c.ctwa_clid IS NULL AND c.attribution_source IS NOT 'meta_instagram'));

  UPDATE conversations SET
    (attribution_source,ad_source_id,ad_headline,ad_body,ad_source_url,ctwa_clid,attribution_campaign,attributed_at)=
      (SELECT a.source_type,a.ad_source_id,a.ad_headline,a.ad_body,a.ad_source_url,a.ctwa_clid,a.campaign_label,a.occurred_at
       FROM conversation_attributions a WHERE a.id=NEW.id)
  WHERE id=NEW.conversation_id AND EXISTS (
    SELECT 1 FROM conversation_attributions a WHERE a.id=NEW.id AND (
      (channel='instagram' AND (attribution_source IS NOT 'meta_instagram'
        OR (a.source_type='meta_instagram' AND a.occurred_at>=conversations.attributed_at)))
      OR (channel='whatsapp' AND (
        (a.ctwa_clid IS NOT NULL AND (conversations.ctwa_clid IS NULL OR a.occurred_at>=conversations.attributed_at))
        OR (conversations.ctwa_clid IS NULL AND (attribution_source IS NOT 'meta_ctwa' OR a.occurred_at>=conversations.attributed_at))
      ))
    )
  );

  UPDATE conversations SET attribution_source='organic',attributed_at=NEW.occurred_at
  WHERE id=NEW.conversation_id AND (tracking_inbound_seen=0 OR channel='instagram') AND attribution_source IS NULL
    AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=NEW.tenant_id);

  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event)
  SELECT c.tenant_id,c.id,'lead:'||c.id||CASE WHEN c.tracking_inbound_seen=0 THEN ':inbound' ELSE ':referral' END,
    NEW.occurred_at,'lead.created'
  FROM conversations c WHERE c.id=NEW.conversation_id AND (c.tracking_inbound_seen=0 OR (
    c.channel='whatsapp' AND EXISTS (SELECT 1 FROM conversation_attributions WHERE id=NEW.id AND source_type='meta_ctwa')
    AND NOT EXISTS (SELECT 1 FROM conversation_attributions WHERE conversation_id=c.id AND source_type='meta_ctwa' AND id<>NEW.id)
  ));

  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,capi_event,capi_flag,requires_click)
  SELECT a.tenant_id,a.conversation_id,'lead:'||a.conversation_id||':ctwa',NEW.occurred_at,'LeadSubmitted','lead_on_ad_message',1
  FROM conversation_attributions a WHERE a.id=NEW.id AND a.ctwa_clid IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM conversation_attributions WHERE conversation_id=a.conversation_id AND ctwa_clid IS NOT NULL AND id<>a.id);

  UPDATE conversations SET tracking_inbound_seen=1,tracking_text_seen=CASE WHEN NEW.is_text=1 THEN 1 ELSE tracking_text_seen END
  WHERE id=NEW.conversation_id AND (tracking_inbound_seen=0 OR (NEW.is_text=1 AND tracking_text_seen=0));
  INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,capi_event,capi_flag,requires_click)
  SELECT a.tenant_id,a.conversation_id,'lead:'||a.conversation_id||':instagram',NEW.occurred_at,'LeadSubmitted','lead_on_ad_message',1
  FROM conversation_attributions a WHERE a.id=NEW.id AND a.source_type='meta_instagram'
    AND NOT EXISTS (SELECT 1 FROM conversation_attributions WHERE conversation_id=a.conversation_id AND source_type='meta_instagram' AND id<>a.id);
END;
CREATE TRIGGER tracking_route_event INSTEAD OF INSERT ON tracking_events
BEGIN
  INSERT OR IGNORE INTO integration_deliveries(id,tenant_id,kind,target_id,event_name,event_id,conversation_id,payload_json)
  SELECT lower(hex(randomblob(16))),w.tenant_id,'webhook',w.id,NEW.webhook_event,'pazo_evt_'||NEW.event_key,NEW.conversation_id,
    json_patch(json_object('event',NEW.webhook_event,'event_id','pazo_evt_'||NEW.event_key,'occurred_at',NEW.occurred_at,
      'workspace_id',w.tenant_id),
      json_object('conversation_id',NEW.conversation_id,'data',json_patch(coalesce(NEW.data_json,'{}'),
        CASE WHEN c.id IS NULL THEN '{}' ELSE json_object('channel',c.channel,
          'attribution',json_object('source',c.attribution_source,'campaign_label',c.attribution_campaign,'ad_source_id',c.ad_source_id,
            'source_label',(SELECT a.source_label FROM conversation_attributions a WHERE a.conversation_id=c.id
              AND a.source_type=c.attribution_source AND a.occurred_at=c.attributed_at ORDER BY a.created_at DESC,a.id DESC LIMIT 1))) END)))
  FROM workspace_webhooks w JOIN tracking_workspaces t ON t.id=w.tenant_id
  LEFT JOIN conversations c ON c.id=NEW.conversation_id AND c.tenant_id=t.id
  WHERE w.tenant_id=NEW.tenant_id AND w.active=1
    AND EXISTS (SELECT 1 FROM json_each(w.events_json) WHERE value=NEW.webhook_event);

  INSERT OR IGNORE INTO integration_deliveries(id,tenant_id,kind,target_id,event_name,event_id,conversation_id,payload_json,channel_account_id,connection_version)
  SELECT lower(hex(randomblob(16))),t.id,'meta_capi','whatsapp',NEW.capi_event,'pazo_evt_'||NEW.event_key,c.id,
    json_object('channel','whatsapp','eventTime',unixepoch(NEW.occurred_at),'clickId',c.ctwa_clid,'clickTime',unixepoch(c.attributed_at),
      'wabaId',w.waba_id,'valueCents',json_extract(NEW.data_json,'$.value_cents')),w.account_id,w.generation
  FROM workspace_tracking_configs cfg JOIN tracking_workspaces t ON t.id=cfg.tenant_id
  JOIN conversations c ON c.id=NEW.conversation_id AND c.tenant_id=t.id AND c.channel='whatsapp'
  JOIN whatsapp_accounts w ON w.tenant_id=t.id AND w.account_id=c.channel_account_id
  LEFT JOIN connection_tracking_configs k ON k.tenant_id=t.id AND k.channel_account_id=w.account_id
  WHERE t.id=NEW.tenant_id AND NEW.capi_event IS NOT NULL AND coalesce(k.enabled,1)=1
    AND nullif(trim(w.waba_id),'') IS NOT NULL
    AND json_extract(cfg.capi_events_json,'$.'||NEW.capi_flag)=1
    AND (c.ctwa_clid IS NOT NULL OR (coalesce(NEW.requires_click,0)=0
      AND length(c.external_contact_id) BETWEEN 8 AND 15 AND c.external_contact_id NOT GLOB '*[^0-9]*'));

  INSERT OR IGNORE INTO integration_deliveries(id,tenant_id,kind,target_id,event_name,event_id,conversation_id,payload_json,channel_account_id,connection_version)
  SELECT lower(hex(randomblob(16))),c.tenant_id,'meta_capi','instagram',NEW.capi_event,'pazo_evt_'||NEW.event_key,c.id,
    json_object('channel','instagram','eventTime',unixepoch(NEW.occurred_at),'igSid',c.external_contact_id,
      'instagramAccountId',a.external_account_id,'valueCents',json_extract(NEW.data_json,'$.value_cents')),a.id,a.connection_version
  FROM workspace_tracking_configs cfg JOIN tracking_workspaces t ON t.id=cfg.tenant_id
  JOIN conversations c ON c.id=NEW.conversation_id AND c.tenant_id=t.id AND c.channel='instagram'
  JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=t.id AND a.channel='instagram'
    AND a.status='connected' AND a.access_token_enc IS NOT NULL
  LEFT JOIN connection_tracking_configs k ON k.tenant_id=t.id AND k.channel_account_id=a.id
  WHERE t.id=NEW.tenant_id AND NEW.capi_event IS NOT NULL AND coalesce(k.enabled,1)=1
    AND json_extract(cfg.capi_events_json,'$.'||NEW.capi_flag)=1
    AND (coalesce(NEW.requires_click,0)=0 OR c.attribution_source='meta_instagram');
END;

CREATE TABLE attendance_qualification_evidence (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  question_id INTEGER NOT NULL CHECK(question_id > 0),
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  excerpt TEXT NOT NULL,
  PRIMARY KEY (tenant_id, conversation_id, rule_id, rule_version, question_id)
);
CREATE TRIGGER crm_qualifying_stage AFTER INSERT ON attendance_qualification_evidence
BEGIN
  UPDATE conversations SET crm_cycle_started_at=datetime('now'),deal_value_cents=NULL,lost_reason=NULL,lost_notes=NULL
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id AND kind IN ('won'));
  UPDATE conversations SET crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_qualifying=1),
    stage_updated_at=datetime('now')
  WHERE id=NEW.conversation_id AND tenant_id=NEW.tenant_id
    AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=NEW.tenant_id)
    AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=NEW.conversation_id
      AND (is_default_initial=1 OR kind='won'))
    AND EXISTS (SELECT 1 FROM crm_stages WHERE tenant_id=NEW.tenant_id AND is_system_qualifying=1);
END;

CREATE TABLE attendance_claude_circuits (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  failures INTEGER NOT NULL DEFAULT 0,
  incident_id TEXT,
  open_until INTEGER NOT NULL DEFAULT 0,
  probe_token TEXT,
  probe_until INTEGER NOT NULL DEFAULT 0
);

CREATE TRIGGER attendance_claude_alert AFTER UPDATE OF incident_id ON attendance_claude_circuits
WHEN NEW.incident_id IS NOT NULL AND OLD.incident_id IS NULL
BEGIN
  INSERT INTO operational_alerts(id,tenant_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,kind)
  SELECT NEW.incident_id,t.id,u.email,t.name,coalesce(t.slug,t.id),coalesce(u.slug,''),datetime('now'),'attendance_claude'
  FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=NEW.tenant_id AND t.active=1 AND u.active=1;
END;

-- [7. Vertical: Orders (Pedidos)]
CREATE TABLE orders_attendance (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  accepts_delivery INTEGER NOT NULL DEFAULT 1 CHECK(accepts_delivery IN (0,1)),
  accepts_pickup INTEGER NOT NULL DEFAULT 1 CHECK(accepts_pickup IN (0,1)),
  min_order_cents INTEGER NOT NULL DEFAULT 0 CHECK(min_order_cents >= 0),
  prep_time_minutes INTEGER NOT NULL DEFAULT 40 CHECK(prep_time_minutes > 0),
  order_hours TEXT,
  accepts_cash_change INTEGER NOT NULL DEFAULT 1 CHECK(accepts_cash_change IN (0,1)),
  accepts_pay_on_delivery INTEGER NOT NULL DEFAULT 1 CHECK(accepts_pay_on_delivery IN (0,1)),
  pix_key TEXT,
  pix_recipient_name TEXT,
  max_concurrent_orders INTEGER CHECK(max_concurrent_orders IS NULL OR max_concurrent_orders > 0),
  suggest_upsell INTEGER NOT NULL DEFAULT 1 CHECK(suggest_upsell IN (0,1)),
  pre_order_enabled INTEGER NOT NULL DEFAULT 0 CHECK(pre_order_enabled IN (0,1)),
  pre_order_min_hours INTEGER NOT NULL DEFAULT 24 CHECK(pre_order_min_hours >= 0),
  pre_order_deposit_percent INTEGER NOT NULL DEFAULT 0 CHECK(pre_order_deposit_percent >= 0 AND pre_order_deposit_percent <= 100),
  allow_catalog_actions INTEGER NOT NULL DEFAULT 1 CHECK(allow_catalog_actions IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE order_option_groups (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  catalog_item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  min_select INTEGER NOT NULL DEFAULT 0 CHECK(min_select >= 0),
  max_select INTEGER NOT NULL DEFAULT 1 CHECK(max_select >= 1),
  allow_half_and_half INTEGER NOT NULL DEFAULT 0 CHECK(allow_half_and_half IN (0,1)),
  pricing_rule TEXT NOT NULL DEFAULT 'sum' CHECK(pricing_rule IN ('sum','max','average')),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (catalog_item_id, tenant_id) REFERENCES catalog_items(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX idx_order_option_groups_item ON order_option_groups(tenant_id, catalog_item_id, position);
CREATE TABLE order_options (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES order_option_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK(price_cents >= 0),
  available INTEGER NOT NULL DEFAULT 1 CHECK(available IN (0,1)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_order_options_group ON order_options(tenant_id, group_id, position);
CREATE TABLE order_delivery_zones (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  fee_cents INTEGER NOT NULL DEFAULT 0 CHECK(fee_cents >= 0),
  estimated_minutes INTEGER NOT NULL DEFAULT 40 CHECK(estimated_minutes > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_order_delivery_zones_tenant ON order_delivery_zones(tenant_id, active, position);
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_number INTEGER NOT NULL CHECK(order_number > 0),
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  channel TEXT CHECK(channel IS NULL OR channel IN ('whatsapp','instagram','manual')),
  customer_name TEXT,
  customer_phone TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('awaiting_payment','new','preparing','out','ready','done','canceled')),
  cancel_reason TEXT CHECK(cancel_reason IS NULL OR cancel_reason IN ('payment_expired')),
  fulfillment_type TEXT NOT NULL DEFAULT 'delivery' CHECK(fulfillment_type IN ('delivery','pickup')),
  delivery_zone_id TEXT REFERENCES order_delivery_zones(id) ON DELETE SET NULL,
  delivery_zone_name TEXT,
  delivery_address_id TEXT REFERENCES contact_addresses(id) ON DELETE SET NULL,
  delivery_address_text TEXT,
  scheduled_for TEXT,
  subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK(subtotal_cents >= 0),
  delivery_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK(delivery_fee_cents >= 0),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK(total_cents >= 0),
  payment_method TEXT NOT NULL DEFAULT 'pix' CHECK(payment_method IN ('pix','card_on_delivery','cash','link','provider')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending','informed','paid','on_delivery')),
  change_for_cents INTEGER CHECK(change_for_cents IS NULL OR change_for_cents >= 0),
  deposit_cents INTEGER CHECK(deposit_cents IS NULL OR deposit_cents >= 0),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  prepared_at TEXT,
  dispatched_at TEXT,
  completed_at TEXT,
  canceled_at TEXT,
  UNIQUE(tenant_id, order_number)
);
CREATE INDEX idx_orders_tenant_status ON orders(tenant_id, status, created_at DESC);
CREATE INDEX idx_orders_tenant_conversation ON orders(tenant_id, conversation_id, created_at DESC) WHERE conversation_id IS NOT NULL;
CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  catalog_item_id TEXT,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0),
  unit_price_cents INTEGER NOT NULL DEFAULT 0 CHECK(unit_price_cents >= 0),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK(total_cents >= 0),
  options_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(options_json) AND json_type(options_json)='array'),
  notes TEXT,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_order_items_order ON order_items(tenant_id, order_id, position);
CREATE TABLE order_drafts (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  items_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(items_json) AND json_type(items_json)='array'),
  fulfillment_type TEXT NOT NULL DEFAULT 'delivery' CHECK(fulfillment_type IN ('delivery','pickup')),
  delivery_zone_id TEXT REFERENCES order_delivery_zones(id) ON DELETE SET NULL,
  delivery_address_id TEXT REFERENCES contact_addresses(id) ON DELETE SET NULL,
  delivery_address_text TEXT,
  scheduled_for TEXT,
  payment_method TEXT CHECK(payment_method IS NULL OR payment_method IN ('pix','card_on_delivery','cash','link','provider')),
  change_for_cents INTEGER CHECK(change_for_cents IS NULL OR change_for_cents >= 0),
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, conversation_id)
);

-- [8. Vertical: Quotes (Orçamentos)]
CREATE TABLE quotes_attendance (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  validity_days INTEGER NOT NULL DEFAULT 7 CHECK(validity_days BETWEEN 1 AND 90),
  conditions TEXT,
  deposit_percent INTEGER NOT NULL DEFAULT 0 CHECK(deposit_percent BETWEEN 0 AND 100),
  pix_key TEXT,
  pix_recipient_name TEXT,
  follow_up INTEGER NOT NULL DEFAULT 1 CHECK(follow_up IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE quote_service_details (
  tenant_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  questions_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(questions_json) AND json_type(questions_json)='array'),
  PRIMARY KEY (tenant_id, item_id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES catalog_items(tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE quotes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  quote_number INTEGER NOT NULL CHECK(quote_number > 0),
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  channel TEXT CHECK(channel IS NULL OR channel IN ('whatsapp','instagram')),
  customer_name TEXT,
  catalog_item_id TEXT,
  service_name TEXT NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(answers_json) AND json_type(answers_json)='array'),
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK(status IN ('waiting','sent','approved','done','declined')),
  note TEXT,
  valid_until TEXT,
  agreed_date TEXT,
  chosen_option_id TEXT,
  approved_cents INTEGER CHECK(approved_cents IS NULL OR approved_cents > 0),
  deposit_cents INTEGER CHECK(deposit_cents IS NULL OR deposit_cents > 0),
  payment_status TEXT NOT NULL DEFAULT 'none' CHECK(payment_status IN ('none','pending','informed','paid')),
  decline_reason TEXT,
  sent_at TEXT,
  follow_up_due_at TEXT,
  follow_up_sent_at TEXT,
  approved_at TEXT,
  declined_at TEXT,
  done_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id, quote_number),
  CHECK(status NOT IN ('approved','done') OR approved_cents IS NOT NULL)
);
CREATE INDEX idx_quotes_tenant_status ON quotes(tenant_id, status, created_at DESC);
CREATE INDEX idx_quotes_tenant_conversation ON quotes(tenant_id, conversation_id, created_at DESC) WHERE conversation_id IS NOT NULL;
CREATE INDEX idx_quotes_follow_up ON quotes(follow_up_due_at) WHERE status='sent' AND follow_up_sent_at IS NULL AND follow_up_due_at IS NOT NULL;
CREATE TABLE quote_options (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK(price_cents > 0),
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_quote_options_quote ON quote_options(tenant_id, quote_id, position);
CREATE TABLE quote_media (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK(media_type IN ('image','audio')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (quote_id, message_id)
);

-- ============================================================================
-- INITIAL SEEDS
-- ============================================================================
INSERT INTO plan_offers (id, plan_id, version, name, responses, transcription, images, professionals, voice, monthly, yearly, published, workspaces) VALUES ('free-v1', 'free', 1, 'Free', 50, 300, 15, NULL, 0, 0, 0, 1, 1);
INSERT INTO plan_offers (id, plan_id, version, name, responses, transcription, images, professionals, voice, monthly, yearly, published, workspaces) VALUES ('pro-v1', 'pro', 1, 'Pro', 3000, 3600, 300, NULL, 900, 19700, 197000, 1, 3);
INSERT INTO plan_offers (id, plan_id, version, name, responses, transcription, images, professionals, voice, monthly, yearly, published, workspaces) VALUES ('ultra-v1', 'ultra', 1, 'Ultra', 10000, 14400, 1000, NULL, 3600, 49700, 497000, 1, 10);
