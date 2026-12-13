// `oauth_states`: o state de uso único de todo login OAuth do Pazo (canais e integrações).
import type { OAuthStateProvider } from './integrations-contract';

export interface OAuthStateRow {
  state_hash: string;
  tenant_id: string;
  user_id: number;
  provider: OAuthStateProvider;
  person_id: number | null;
  intent: 'add' | 'reconnect';
  target_account_id: number | null;
  expected_connection_version: number | null;
  code_verifier_enc: string | null;
  finish_origin: string | null;
  return_to: string | null;
  pending_tokens_enc: string | null;
  expires_at: number;
  consumed_at: number | null;
}

export interface NewOAuthState {
  stateHash: string;
  tenantId: string;
  userId: number;
  provider: OAuthStateProvider;
  personId?: number | null;
  intent?: 'add' | 'reconnect';
  targetAccountId?: number | null;
  expectedConnectionVersion?: number | null;
  codeVerifierEnc?: string | null;
  finishOrigin?: string | null;
  returnTo?: string | null;
  expiresAt: number;
}

/** Grava o state novo e limpa os vencidos no mesmo lote. */
export async function insertOAuthState(db: D1Database, state: NewOAuthState, now: number) {
  await db.batch([
    db.prepare('DELETE FROM oauth_states WHERE expires_at<=?1').bind(now),
    db
      .prepare(`INSERT INTO oauth_states(state_hash,tenant_id,user_id,provider,person_id,
        intent,target_account_id,expected_connection_version,
        code_verifier_enc,finish_origin,return_to,expires_at)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)`)
      .bind(
        state.stateHash,
        state.tenantId,
        state.userId,
        state.provider,
        state.personId ?? null,
        state.intent ?? 'add',
        state.targetAccountId ?? null,
        state.expectedConnectionVersion ?? null,
        state.codeVerifierEnc ?? null,
        state.finishOrigin ?? null,
        state.returnTo ?? null,
        state.expiresAt,
      ),
  ]);
}

/** State ainda utilizável (não usado e não vencido). */
export function findOpenOAuthState(
  db: D1Database,
  stateHash: string,
  provider: OAuthStateProvider,
  now: number,
) {
  return db
    .prepare(`SELECT * FROM oauth_states WHERE state_hash=?1 AND provider=?2
      AND consumed_at IS NULL AND expires_at>?3`)
    .bind(stateHash, provider, now)
    .first<OAuthStateRow>();
}

/** Guarda o resultado da troca do código uma única vez (o retorno do serviço não se repete). */
export async function storeOAuthPendingTokens(
  db: D1Database,
  stateHash: string,
  provider: OAuthStateProvider,
  pendingTokensEnc: string,
  now: number,
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE oauth_states SET pending_tokens_enc=?3 WHERE state_hash=?1 AND provider=?2
      AND consumed_at IS NULL AND pending_tokens_enc IS NULL AND expires_at>?4`)
    .bind(stateHash, provider, pendingTokensEnc, now)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** Marca o state como usado, só para quem o criou, e devolve a linha. */
export function consumeOAuthStateRow(
  db: D1Database,
  stateHash: string,
  provider: OAuthStateProvider,
  userId: number | null,
  now: number,
) {
  return db
    .prepare(`UPDATE oauth_states SET consumed_at=?4 WHERE state_hash=?1 AND provider=?2
      AND (?3 IS NULL OR user_id=?3) AND consumed_at IS NULL AND expires_at>?4 RETURNING *`)
    .bind(stateHash, provider, userId, now)
    .first<OAuthStateRow>();
}

/** Peça de gravação: apaga o token pendente depois de virar ligação. */
export function clearOAuthPendingTokensStatement(db: D1Database, stateHash: string) {
  return db
    .prepare('UPDATE oauth_states SET pending_tokens_enc=NULL WHERE state_hash=?1')
    .bind(stateHash);
}

export async function clearOAuthPendingTokens(db: D1Database, stateHash: string) {
  await clearOAuthPendingTokensStatement(db, stateHash).run();
}

/** Peça de gravação: apaga os states abertos de um negócio num serviço (ao desconectar). */
export function deleteTenantOAuthStatesStatement(
  db: D1Database,
  tenantId: string,
  provider: OAuthStateProvider,
  targetAccountId?: number | null,
) {
  if (targetAccountId !== undefined) {
    return db
      .prepare(
        'DELETE FROM oauth_states WHERE tenant_id=?1 AND provider=?2 AND target_account_id=?3',
      )
      .bind(tenantId, provider, targetAccountId);
  }
  return db
    .prepare('DELETE FROM oauth_states WHERE tenant_id=?1 AND provider=?2')
    .bind(tenantId, provider);
}

/** Apaga os logins pela metade de um dono de ligação (negócio ou pessoa) num serviço. */
export async function deleteOpenOAuthStates(
  db: D1Database,
  tenantId: string,
  provider: OAuthStateProvider,
  personId: number | null,
) {
  await db
    .prepare('DELETE FROM oauth_states WHERE tenant_id=?1 AND provider=?2 AND person_id IS ?3')
    .bind(tenantId, provider, personId)
    .run();
}

export async function purgeExpiredOAuthStates(db: D1Database, now: number) {
  await db.prepare('DELETE FROM oauth_states WHERE expires_at<=?1').bind(now).run();
}
