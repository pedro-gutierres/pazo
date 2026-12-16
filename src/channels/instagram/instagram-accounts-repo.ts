import { AppError } from '../../shared/errors';
import type { InstagramConnectionRef } from '../../shared/types';
import { teamMemberHasWorkspaceSql } from '../../account';
import { deleteTenantOAuthStatesStatement } from '../../integrations';
import type { ResolvedChannelConnection } from '../core/connection';
import type { ChannelAccountRow } from '../core/connection-repo';

export type InstagramAccount = Pick<
  ChannelAccountRow,
  | 'id'
  | 'tenant_id'
  | 'external_account_id'
  | 'access_token_enc'
  | 'username'
  | 'display_name'
  | 'status'
  | 'last_error'
  | 'connected_at'
  | 'connection_version'
  | 'ai_enabled'
  | 'ai_version'
  | 'metadata_json'
>;

/** Conta do Instagram de uma conexão; `null` se ela é de outro canal. */
export const instagramAccountFrom = (
  connection: ResolvedChannelConnection,
): InstagramAccount | null => (connection.channel === 'instagram' ? connection.account : null);

const accountFields =
  'id,tenant_id,external_account_id,access_token_enc,username,display_name,status,last_error,connected_at,connection_version,ai_enabled,ai_version,metadata_json';

export function instagramAccountById(db: D1Database, tenantId: string, accountId: number) {
  return db
    .prepare(
      `SELECT ${accountFields} FROM channel_accounts
       WHERE tenant_id=?1 AND id=?2 AND channel='instagram'`,
    )
    .bind(tenantId, accountId)
    .first<InstagramAccount>();
}

export async function listInstagramAccountsForWorkspace(
  db: D1Database,
  tenantId: string,
): Promise<InstagramAccount[]> {
  const { results } = await db
    .prepare(
      `SELECT ${accountFields} FROM channel_accounts
       WHERE tenant_id=?1 AND channel='instagram' AND status<>'disconnected'
       ORDER BY id ASC`,
    )
    .bind(tenantId)
    .all<InstagramAccount>();
  return results;
}

export function instagramAccountForWorkspace(db: D1Database, tenantId: string) {
  return db
    .prepare(`SELECT ${accountFields} FROM channel_accounts WHERE tenant_id=?1 AND channel='instagram'
    ORDER BY (status='connected') DESC, id ASC LIMIT 1`)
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
  reconnectTarget?: { targetAccountId: number; expectedConnectionVersion: number } | null,
) {
  const now = new Date().toISOString();
  const reconnectGuard = reconnectTarget
    ? `AND EXISTS (SELECT 1 FROM channel_accounts ca
        WHERE ca.id=?12 AND ca.tenant_id=?1 AND ca.channel='instagram'
          AND ca.external_account_id=?2 AND ca.connection_version=?13)`
    : '';
  return db
    .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,access_token_enc,business_portfolio_id,
      username,display_name,status,metadata_json,connected_at,updated_at,connection_version)
    SELECT ?1,'instagram',?2,?3,?4,?5,?6,'connected',?7,?8,?8,1
    WHERE EXISTS (SELECT 1 FROM oauth_states s WHERE s.state_hash=?10 AND s.tenant_id=?1 AND s.user_id=?9
      AND s.provider='instagram' AND s.consumed_at IS NOT NULL AND s.expires_at>?11)
    AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND (t.owner_user_id=?9 OR ${teamMemberHasWorkspaceSql('t', '?9', "'admin'")}))
    ${reconnectGuard}
    ON CONFLICT(tenant_id,channel,external_account_id) DO UPDATE SET access_token_enc=excluded.access_token_enc,
      business_portfolio_id=excluded.business_portfolio_id,username=excluded.username,display_name=excluded.display_name,
      status='connected',last_error=NULL,metadata_json=excluded.metadata_json,
      health_status='connected',health_updated_at=excluded.updated_at,health_error=NULL,alert_sent_at=NULL,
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
      ...(reconnectTarget
        ? [reconnectTarget.targetAccountId, reconnectTarget.expectedConnectionVersion]
        : []),
    )
    .run();
}

export async function invalidateInstagramCredential(db: D1Database, account: InstagramAccount) {
  const current = `channel='instagram' AND connection_version=?4
    AND status='connected' AND access_token_enc=?5`;
  const args = [
    new Date().toISOString(),
    account.id,
    account.tenant_id,
    account.connection_version,
    account.access_token_enc,
  ];
  // A queda de saúde é observada enquanto a conta ainda está conectada, na mesma transação.
  const [, result] = await db.batch([
    db
      .prepare(`UPDATE channel_accounts SET health_status='disconnected',health_error='reconnect_required',
      health_updated_at=?1,alert_sent_at=NULL WHERE id=?2 AND tenant_id=?3 AND ${current}`)
      .bind(...args),
    db
      .prepare(`UPDATE channel_accounts SET status='error',last_error='reconnect_required',access_token_enc=NULL,
      updated_at=?1,connection_version=connection_version+1 WHERE id=?2 AND tenant_id=?3 AND ${current}`)
      .bind(...args),
  ]);
  return result;
}

export async function disconnectWorkspaceInstagram(
  db: D1Database,
  tenantId: string,
  options?: { channelAccountId?: number; expectedConnectionVersion?: number },
) {
  let targetId = options?.channelAccountId;
  if (targetId === undefined) {
    const active = await listInstagramAccountsForWorkspace(db, tenantId);
    if (active.length > 1) {
      throw new AppError(
        400,
        'CONNECTION_ID_REQUIRED',
        'Informe qual conta do Instagram deseja desconectar.',
      );
    }
    targetId = active[0]?.id;
    if (targetId === undefined) {
      await deleteTenantOAuthStatesStatement(db, tenantId, 'instagram').run();
      return;
    }
  } else {
    const existing = await instagramAccountById(db, tenantId, targetId);
    if (!existing) {
      throw new AppError(404, 'CONNECTION_NOT_FOUND', 'Conta do Instagram não encontrada.');
    }
    if (
      options?.expectedConnectionVersion !== undefined &&
      existing.connection_version !== options.expectedConnectionVersion
    ) {
      throw new AppError(
        409,
        'CONNECTION_CONFLICT',
        'Isso mudou em outra tela. Confira antes de continuar.',
      );
    }
  }
  await db.batch([
    deleteTenantOAuthStatesStatement(
      db,
      tenantId,
      'instagram',
      options?.channelAccountId !== undefined ? targetId : undefined,
    ),
    db
      .prepare(`UPDATE channel_accounts SET status='disconnected',last_error=NULL,access_token_enc=NULL,
      updated_at=?3,connection_version=connection_version+1
      WHERE tenant_id=?1 AND id=?2 AND channel='instagram' AND status<>'disconnected'
        AND (?4 IS NULL OR connection_version=?4)`)
      .bind(
        tenantId,
        targetId,
        new Date().toISOString(),
        options?.expectedConnectionVersion ?? null,
      ),
  ]);
}
