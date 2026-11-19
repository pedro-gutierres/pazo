ALTER TABLE channel_accounts ADD COLUMN access_token_enc TEXT;
ALTER TABLE channel_accounts ADD COLUMN business_portfolio_id TEXT;
ALTER TABLE channel_accounts ADD COLUMN display_name TEXT;
ALTER TABLE channel_accounts ADD COLUMN username TEXT;
ALTER TABLE channel_accounts ADD COLUMN status TEXT NOT NULL DEFAULT 'connected'
  CHECK (status IN ('connected', 'disconnected', 'error'));
ALTER TABLE channel_accounts ADD COLUMN last_error TEXT;
ALTER TABLE channel_accounts ADD COLUMN connected_at TEXT;
ALTER TABLE channel_accounts ADD COLUMN updated_at TEXT;
ALTER TABLE channel_accounts ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE channel_accounts ADD COLUMN connection_version INTEGER NOT NULL DEFAULT 0;
UPDATE channel_accounts SET updated_at=created_at;

-- WhatsApp account rows are historical aliases. Its live routing still uses tenants.
CREATE UNIQUE INDEX idx_connected_channel_account
  ON channel_accounts(channel,external_account_id) WHERE status='connected' AND channel<>'whatsapp';
CREATE UNIQUE INDEX idx_connected_instagram_workspace
  ON channel_accounts(tenant_id) WHERE status='connected' AND channel='instagram';

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX idx_oauth_states_expiry ON oauth_states(expires_at);

ALTER TABLE conversations ADD COLUMN contact_username TEXT;

CREATE TABLE message_attachments (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  media_key TEXT NOT NULL,
  media_mime TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('image','audio')),
  PRIMARY KEY (message_id,position)
);

CREATE TRIGGER instagram_cancel_pending_replies AFTER UPDATE OF status ON channel_accounts
WHEN OLD.channel='instagram' AND OLD.status='connected' AND NEW.status<>'connected' BEGIN
  UPDATE conversations SET reply_scheduled_for=NULL,reply_epoch=reply_epoch+1
    WHERE tenant_id=OLD.tenant_id AND channel_account_id=OLD.id AND channel='instagram';
  UPDATE messages SET status='answered'
    WHERE tenant_id=OLD.tenant_id AND channel_account_id=OLD.id AND channel='instagram'
      AND direction='in' AND status='received';
  UPDATE plan_usage SET status='released'
    WHERE tenant_id=OLD.tenant_id AND status='reserved' AND request_id IN (
      SELECT 'reply:' || r.conversation_id || ':' || r.trigger_message_id
      FROM whatsapp_reply_runs r JOIN conversations c ON c.id=r.conversation_id
      WHERE c.channel_account_id=OLD.id AND r.terminal=0
    );
  UPDATE whatsapp_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,delivery_json=NULL,sending_part=NULL
    WHERE terminal=0 AND conversation_id IN (SELECT id FROM conversations WHERE channel_account_id=OLD.id);
END;

CREATE INDEX idx_instagram_recent_inbound ON messages(tenant_id, conversation_id, provider_received_at DESC)
  WHERE channel='instagram' AND direction='in' AND provider_received_at IS NOT NULL;
