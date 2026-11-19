-- Identity is scoped to the business, channel and connected account.
CREATE TABLE channel_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  channel TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id, channel, external_account_id)
);
CREATE INDEX idx_channel_accounts_lookup ON channel_accounts(channel, external_account_id);

INSERT INTO channel_accounts(tenant_id, channel, external_account_id)
SELECT id, 'whatsapp', phone_number_id FROM tenants;

CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  channel TEXT NOT NULL,
  channel_account_id INTEGER NOT NULL REFERENCES channel_accounts(id),
  external_contact_id TEXT NOT NULL,
  contact_name TEXT,
  ai_paused INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id, channel, channel_account_id, external_contact_id)
);
CREATE INDEX idx_conversations_tenant_channel ON conversations(tenant_id, channel, updated_at);

INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_name,ai_paused)
SELECT lower(hex(randomblob(16))), m.tenant_id, 'whatsapp', a.id, m.contact_wa_id,
  MAX(m.contact_name), COALESCE(MAX(cs.ai_paused),0)
FROM messages m JOIN channel_accounts a ON a.tenant_id=m.tenant_id AND a.channel='whatsapp'
LEFT JOIN conversation_states cs ON cs.tenant_id=m.tenant_id AND cs.contact_wa_id=m.contact_wa_id
GROUP BY m.tenant_id,a.id,m.contact_wa_id;

INSERT OR IGNORE INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,ai_paused)
SELECT lower(hex(randomblob(16))), cs.tenant_id,'whatsapp',a.id,cs.contact_wa_id,cs.ai_paused
FROM conversation_states cs JOIN channel_accounts a ON a.tenant_id=cs.tenant_id AND a.channel='whatsapp';

INSERT OR IGNORE INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id)
SELECT lower(hex(randomblob(16))), ap.tenant_id,'whatsapp',a.id,ap.contact_wa_id
FROM appointments ap JOIN channel_accounts a ON a.tenant_id=ap.tenant_id AND a.channel='whatsapp';

ALTER TABLE messages RENAME TO messages_legacy;
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  channel TEXT NOT NULL DEFAULT 'whatsapp',
  channel_account_id INTEGER REFERENCES channel_accounts(id),
  conversation_id TEXT REFERENCES conversations(id),
  external_contact_id TEXT,
  contact_wa_id TEXT,
  contact_name TEXT,
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  wa_message_id TEXT UNIQUE,
  external_message_id TEXT,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'received',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  media_key TEXT,
  media_mime TEXT,
  media_type TEXT
);
INSERT INTO messages(id,tenant_id,channel,channel_account_id,conversation_id,external_contact_id,
  contact_wa_id,contact_name,direction,wa_message_id,external_message_id,body,status,created_at,media_key,media_mime,media_type)
SELECT m.id,m.tenant_id,'whatsapp',c.channel_account_id,c.id,m.contact_wa_id,
  m.contact_wa_id,m.contact_name,m.direction,m.wa_message_id,m.wa_message_id,m.body,m.status,m.created_at,
  m.media_key,m.media_mime,m.media_type
FROM messages_legacy m LEFT JOIN conversations c ON c.tenant_id=m.tenant_id AND c.channel='whatsapp' AND c.external_contact_id=m.contact_wa_id;
DROP TABLE messages_legacy;
CREATE INDEX idx_messages_conversa ON messages(tenant_id,contact_wa_id,id);
CREATE INDEX idx_messages_tenant_id ON messages(tenant_id,id);
CREATE INDEX idx_messages_channel_conversation ON messages(tenant_id,channel,conversation_id,id);
CREATE UNIQUE INDEX idx_messages_external ON messages(channel_account_id,external_message_id) WHERE external_message_id IS NOT NULL;

ALTER TABLE appointments ADD COLUMN origin_conversation_id TEXT REFERENCES conversations(id);
ALTER TABLE appointments ADD COLUMN origin_channel TEXT NOT NULL DEFAULT 'whatsapp';
UPDATE appointments SET origin_conversation_id=(SELECT c.id FROM conversations c
  WHERE c.tenant_id=appointments.tenant_id AND c.channel='whatsapp' AND c.external_contact_id=appointments.contact_wa_id LIMIT 1);
DROP TABLE conversation_states;
