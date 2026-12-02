import type { InstagramConnectionRef } from '../../shared/types';
import { teamMemberHasWorkspaceSql } from '../../account/team-access';

export interface InstagramAccount {
  id: number;
  tenant_id: string;
  external_account_id: string;
  access_token_enc: string | null;
  username: string | null;
  display_name: string | null;
  status: 'connected' | 'disconnected' | 'error';
  last_error: string | null;
  connected_at: string | null;
  connection_version: number;
  ai_enabled: number;
  ai_version: number;
  metadata_json: string | null;
}

const accountFields =
  'id,tenant_id,external_account_id,access_token_enc,username,display_name,status,last_error,connected_at,connection_version,ai_enabled,ai_version,metadata_json';

export function instagramAccountForWorkspace(db: D1Database, tenantId: string) {
  return db
    .prepare(`SELECT ${accountFields} FROM channel_accounts WHERE tenant_id=?1 AND channel='instagram'
    ORDER BY (status='connected') DESC,updated_at DESC,id DESC LIMIT 1`)
    .bind(tenantId)
    .first<InstagramAccount>();
}

export function connectedInstagramByExternalId(db: D1Database, externalId: string) {
  return db
    .prepare(`SELECT ${accountFields} FROM channel_accounts
    WHERE channel='instagram' AND external_account_id=?1 AND status='connected' AND access_token_enc IS NOT NULL`)
    .bind(externalId)
    .first<InstagramAccount>();
}

export function connectedInstagramForConversation(
  db: D1Database,
  tenantId: string,
  accountId: number,
) {
  return db
    .prepare(`SELECT ${accountFields} FROM channel_accounts
    WHERE id=?1 AND tenant_id=?2 AND channel='instagram' AND status='connected' AND access_token_enc IS NOT NULL
      AND EXISTS (SELECT 1 FROM tenants WHERE id=?2 AND active=1)`)
    .bind(accountId, tenantId)
    .first<InstagramAccount>();
}

export function instagramConnectionMatches(
  account: InstagramAccount | null,
  ref: InstagramConnectionRef,
  externalId: string,
): account is InstagramAccount {
  return Boolean(
    account &&
      account.id === ref.channelAccountId &&
      account.tenant_id === ref.tenantId &&
      account.connection_version === ref.connectionVersion &&
      account.external_account_id === externalId,
  );
}

export function saveInstagramConnection(
  db: D1Database,
  tenantId: string,
  profile: {
    id: string;
    username: string | null;
    name: string | null;
    businessId: string;
  },
  encryptedToken: string,
  metadata: string,
  userId: number,
  stateHash: string,
) {
  const now = new Date().toISOString();
  return db
    .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,access_token_enc,business_portfolio_id,
      username,display_name,status,metadata_json,connected_at,updated_at,connection_version)
    SELECT ?1,'instagram',?2,?3,?4,?5,?6,'connected',?7,?8,?8,1
    WHERE EXISTS (SELECT 1 FROM oauth_states s WHERE s.state_hash=?10 AND s.tenant_id=?1 AND s.user_id=?9
      AND s.channel='instagram' AND s.consumed_at IS NOT NULL AND s.expires_at>?11)
    AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND (t.owner_user_id=?9 OR ${teamMemberHasWorkspaceSql('t', '?9', "'admin'")}))
    ON CONFLICT(tenant_id,channel,external_account_id) DO UPDATE SET access_token_enc=excluded.access_token_enc,
      business_portfolio_id=excluded.business_portfolio_id,username=excluded.username,display_name=excluded.display_name,
      status='connected',last_error=NULL,metadata_json=excluded.metadata_json,
      connected_at=CASE WHEN channel_accounts.status='connected' THEN channel_accounts.connected_at ELSE excluded.connected_at END,
      updated_at=excluded.updated_at,
      connection_version=connection_version+CASE WHEN channel_accounts.status='connected' THEN 0 ELSE 1 END`)
    .bind(
      tenantId,
      profile.id,
      encryptedToken,
      profile.businessId,
      profile.username,
      profile.name,
      metadata,
      now,
      userId,
      stateHash,
      Date.now(),
    )
    .run();
}

export function invalidateInstagramCredential(db: D1Database, account: InstagramAccount) {
  return db
    .prepare(`UPDATE channel_accounts SET status='error',last_error='reconnect_required',access_token_enc=NULL,
    updated_at=?1,connection_version=connection_version+1
    WHERE id=?2 AND tenant_id=?3 AND channel='instagram' AND connection_version=?4
      AND status='connected' AND access_token_enc=?5`)
    .bind(
      new Date().toISOString(),
      account.id,
      account.tenant_id,
      account.connection_version,
      account.access_token_enc,
    )
    .run();
}

export async function disconnectWorkspaceInstagram(db: D1Database, tenantId: string) {
  await db.batch([
    db
      .prepare("DELETE FROM oauth_states WHERE tenant_id=?1 AND channel='instagram'")
      .bind(tenantId),
    db
      .prepare(`UPDATE channel_accounts SET status='disconnected',last_error=NULL,access_token_enc=NULL,
      updated_at=?2,connection_version=connection_version+1
      WHERE id=(SELECT id FROM channel_accounts WHERE tenant_id=?1 AND channel='instagram' AND status<>'disconnected'
        ORDER BY (status='connected') DESC,updated_at DESC,id DESC LIMIT 1)`)
      .bind(tenantId, new Date().toISOString()),
  ]);
}

/** Guarda o estado do login do Instagram (só o hash) e limpa os vencidos. */
export async function createInstagramOAuthState(
  db: D1Database,
  stateHash: string,
  tenantId: string,
  userId: number,
  now: number,
  expiresAt: number,
) {
  await db.batch([
    db.prepare('DELETE FROM oauth_states WHERE expires_at<=?1').bind(now),
    db
      .prepare(`INSERT INTO oauth_states(state_hash,tenant_id,user_id,channel,expires_at)
        VALUES(?1,?2,?3,'instagram',?4)`)
      .bind(stateHash, tenantId, userId, expiresAt),
  ]);
}

/** Consome o estado do login uma única vez e devolve o negócio que iniciou a conexão. */
export function consumeInstagramOAuthState(
  db: D1Database,
  stateHash: string,
  userId: number,
  now: number,
) {
  return db
    .prepare(`UPDATE oauth_states SET consumed_at=?3 WHERE state_hash=?1 AND user_id=?2
      AND channel='instagram' AND consumed_at IS NULL AND expires_at>?3 RETURNING tenant_id`)
    .bind(stateHash, userId, now)
    .first<{ tenant_id: string }>();
}
