import { teamMemberHasWorkspaceSql } from '../../account';
import type { RuleBehavior } from '../../rules';
import {
  DEFAULT_ATTENDANCE_PROFILE_ID,
  parseBehaviorOverrides,
} from './attendance-profile-contract';

export interface AttendanceProfileRow {
  tenant_id: string;
  id: string;
  name: string;
  is_default: number;
  behavior_overrides_json: string;
  revision: number;
  archived_at: string | null;
  creation_request_id: string | null;
  creation_payload_hash: string | null;
  created_at: string;
  updated_at: string;
}

export interface AttendanceBindingRow {
  tenant_id: string;
  channel_account_id: number;
  attendance_id: string;
  revision: number;
  updated_at: string;
}

export interface BoundAccountRow {
  channel_account_id: number;
  channel: 'whatsapp' | 'instagram';
  external_account_id: string;
  display_name: string | null;
  username: string | null;
  metadata_json: string | null;
  status: 'connected' | 'disconnected' | 'error';
  health_status: 'unknown' | 'connected' | 'disconnected' | 'error';
  connection_version: number;
  ai_enabled: number;
  ai_version: number;
  attendance_id: string | null;
  binding_revision: number | null;
}

const profileColumns = `tenant_id,id,name,is_default,behavior_overrides_json,revision,archived_at,
  creation_request_id,creation_payload_hash,created_at,updated_at`;

export function ensureDefaultAttendanceProfileStatement(db: D1Database, tenantId: string) {
  return db
    .prepare(
      `INSERT OR IGNORE INTO attendance_profiles(tenant_id,id,name,is_default)
       VALUES(?1,?2,'Principal',1)`,
    )
    .bind(tenantId, DEFAULT_ATTENDANCE_PROFILE_ID);
}

export async function listAttendanceProfiles(
  db: D1Database,
  tenantId: string,
  includeArchived = false,
): Promise<AttendanceProfileRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${profileColumns}
       FROM attendance_profiles
       WHERE tenant_id=?1 AND (?2=1 OR archived_at IS NULL)
       ORDER BY is_default DESC, name COLLATE NOCASE ASC, id ASC`,
    )
    .bind(tenantId, includeArchived ? 1 : 0)
    .all<AttendanceProfileRow>();
  return results;
}

export async function getAttendanceProfile(
  db: D1Database,
  tenantId: string,
  profileId: string,
): Promise<AttendanceProfileRow | null> {
  return db
    .prepare(`SELECT ${profileColumns} FROM attendance_profiles WHERE tenant_id=?1 AND id=?2`)
    .bind(tenantId, profileId)
    .first<AttendanceProfileRow>();
}

export async function findAttendanceProfileByRequestId(
  db: D1Database,
  tenantId: string,
  requestId: string,
): Promise<AttendanceProfileRow | null> {
  return db
    .prepare(
      `SELECT ${profileColumns}
       FROM attendance_profiles
       WHERE tenant_id=?1 AND creation_request_id=?2`,
    )
    .bind(tenantId, requestId)
    .first<AttendanceProfileRow>();
}

export function insertAttendanceProfileStatement(
  db: D1Database,
  input: {
    tenantId: string;
    id: string;
    name: string;
    overrides: Partial<RuleBehavior>;
    requestId: string;
    payloadHash: string;
  },
) {
  return db
    .prepare(
      `INSERT INTO attendance_profiles
         (tenant_id,id,name,is_default,behavior_overrides_json,revision,creation_request_id,creation_payload_hash)
       VALUES (?1,?2,?3,0,?4,1,?5,?6)`,
    )
    .bind(
      input.tenantId,
      input.id,
      input.name,
      JSON.stringify(input.overrides),
      input.requestId,
      input.payloadHash,
    );
}

export function updateAttendanceProfileStatement(
  db: D1Database,
  input: {
    tenantId: string;
    id: string;
    expectedRevision: number;
    name: string;
    overrides: Partial<RuleBehavior>;
  },
) {
  return db
    .prepare(
      `UPDATE attendance_profiles
       SET name=?4, behavior_overrides_json=?5, revision=revision+1,
           updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE tenant_id=?1 AND id=?2 AND revision=?3 AND archived_at IS NULL`,
    )
    .bind(
      input.tenantId,
      input.id,
      input.expectedRevision,
      input.name,
      JSON.stringify(input.overrides),
    );
}

export function archiveAttendanceProfileStatement(
  db: D1Database,
  tenantId: string,
  profileId: string,
  expectedRevision: number,
) {
  return db
    .prepare(
      `UPDATE attendance_profiles
       SET archived_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
           revision=revision+1,
           updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE tenant_id=?1 AND id=?2 AND revision=?3
         AND is_default=0 AND archived_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM attendance_bindings b
           WHERE b.tenant_id=?1 AND b.attendance_id=?2
         )`,
    )
    .bind(tenantId, profileId, expectedRevision);
}

export async function listAttendanceBindings(
  db: D1Database,
  tenantId: string,
): Promise<AttendanceBindingRow[]> {
  const { results } = await db
    .prepare(
      `SELECT tenant_id,channel_account_id,attendance_id,revision,updated_at
       FROM attendance_bindings
       WHERE tenant_id=?1
       ORDER BY channel_account_id ASC`,
    )
    .bind(tenantId)
    .all<AttendanceBindingRow>();
  return results;
}

export async function getAttendanceBindingForAccount(
  db: D1Database,
  tenantId: string,
  channelAccountId: number,
): Promise<AttendanceBindingRow | null> {
  return db
    .prepare(
      `SELECT tenant_id,channel_account_id,attendance_id,revision,updated_at
       FROM attendance_bindings
       WHERE tenant_id=?1 AND channel_account_id=?2`,
    )
    .bind(tenantId, channelAccountId)
    .first<AttendanceBindingRow>();
}

export async function listBoundAccountsForTenant(
  db: D1Database,
  tenantId: string,
): Promise<BoundAccountRow[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id AS channel_account_id, a.channel, a.external_account_id,
              a.display_name, a.username, a.metadata_json,
              a.status, a.health_status, a.connection_version,
              a.ai_enabled, a.ai_version,
              b.attendance_id AS attendance_id,
              b.revision AS binding_revision
       FROM channel_accounts a
       LEFT JOIN attendance_bindings b
         ON b.tenant_id = a.tenant_id AND b.channel_account_id = a.id
       WHERE a.tenant_id = ?1
       ORDER BY a.id ASC`,
    )
    .bind(tenantId)
    .all<BoundAccountRow>();
  return results;
}

export function upsertAttendanceBindingStatement(
  db: D1Database,
  input: {
    tenantId: string;
    channelAccountId: number;
    attendanceId: string;
    expectedBindingRevision: number | null;
    expectedConnectionVersion: number;
  },
) {
  return db
    .prepare(
      `INSERT INTO attendance_bindings(tenant_id,channel_account_id,attendance_id,revision,updated_at)
       SELECT ?1,?2,?3,1,strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM channel_accounts a
       JOIN attendance_profiles p ON p.tenant_id=a.tenant_id AND p.id=?3 AND p.archived_at IS NULL
       JOIN tenants t ON t.id=a.tenant_id AND t.active=1
       WHERE a.tenant_id=?1 AND a.id=?2 AND a.connection_version=?5
         AND (
           (?4 IS NULL AND NOT EXISTS (
             SELECT 1 FROM attendance_bindings b WHERE b.tenant_id=?1 AND b.channel_account_id=?2
           ))
           OR
           (?4 IS NOT NULL AND EXISTS (
             SELECT 1 FROM attendance_bindings b
             WHERE b.tenant_id=?1 AND b.channel_account_id=?2 AND b.revision=?4
           ))
         )
       ON CONFLICT(tenant_id,channel_account_id) DO UPDATE SET
         attendance_id=excluded.attendance_id,
         revision=attendance_bindings.revision+1,
         updated_at=excluded.updated_at`,
    )
    .bind(
      input.tenantId,
      input.channelAccountId,
      input.attendanceId,
      input.expectedBindingRevision,
      input.expectedConnectionVersion,
    );
}

/** Pausa um conjunto exato de contas de um negócio (mantém contas já pausadas intactas). */
export function pauseAccountIdsStatement(
  db: D1Database,
  tenantId: string,
  accountIds: readonly number[],
  requirePriorChanges = false,
) {
  const placeholders = accountIds.map((_, i) => `?${i + 2}`).join(',');
  return db
    .prepare(
      `UPDATE channel_accounts
       SET ai_enabled=0, ai_version=ai_version+1
       WHERE tenant_id=?1 AND ai_enabled=1 AND id IN (${placeholders})
         ${requirePriorChanges ? 'AND changes()=1' : ''}`,
    )
    .bind(tenantId, ...accountIds);
}

/**
 * Pausa em massa atômica: só altera as contas se TODAS as contas ligadas do negócio
 * coincidirem exatamente com os alvos e versões revisadas (sem efeito parcial em corrida).
 */
export function pauseAllAccountsAtomicStatement(
  db: D1Database,
  tenantId: string,
  targets: ReadonlyArray<{
    channelAccountId: number;
    expectedConnectionVersion: number;
    expectedAiVersion: number;
  }>,
  userId: number,
) {
  const expected = targets.map((t) => [
    t.channelAccountId,
    t.expectedConnectionVersion,
    t.expectedAiVersion,
  ]);
  return db
    .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
   WHERE tenant_id=?1 AND status='connected' AND ai_enabled=1
   AND (SELECT json_group_array(json_array(c.id,c.connection_version,c.ai_version) ORDER BY c.id)
   FROM channel_accounts c WHERE c.tenant_id=?1 AND c.status='connected' AND c.ai_enabled=1)=?2
   AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1
     AND (t.owner_user_id=?3 OR ${teamMemberHasWorkspaceSql('t', '?3', "'admin'")}))`)
    .bind(tenantId, JSON.stringify(expected), userId);
}

/** Pausa uma única conta somente se sua versão de conexão e versão de IA coincidirem. */
export function pauseAccountCheckedStatement(
  db: D1Database,
  tenantId: string,
  channelAccountId: number,
  expectedConnectionVersion: number,
  expectedAiVersion: number,
) {
  return db
    .prepare(
      `UPDATE channel_accounts
       SET ai_enabled=0, ai_version=ai_version+1
       WHERE tenant_id=?1 AND id=?2 AND connection_version=?3 AND ai_version=?4 AND ai_enabled=1`,
    )
    .bind(tenantId, channelAccountId, expectedConnectionVersion, expectedAiVersion);
}

/** Lê o perfil efetivo (id, revisão e overrides) associado explicitamente a uma conta (ou o padrão quando sem conta). */
export async function resolveProfileForAccount(
  db: D1Database,
  tenantId: string,
  channelAccountId?: number | null,
): Promise<{
  id: string;
  name: string;
  revision: number;
  isDefault: boolean;
  overrides: Partial<RuleBehavior>;
} | null> {
  const row = channelAccountId
    ? await db
        .prepare(
          `SELECT p.id, p.name, p.revision, p.is_default, p.behavior_overrides_json
           FROM attendance_bindings b
           JOIN attendance_profiles p
             ON p.tenant_id=b.tenant_id AND p.id=b.attendance_id AND p.archived_at IS NULL
           WHERE b.tenant_id=?1 AND b.channel_account_id=?2`,
        )
        .bind(tenantId, channelAccountId)
        .first<{
          id: string;
          name: string;
          revision: number;
          is_default: number;
          behavior_overrides_json: string;
        }>()
    : await db
        .prepare(
          `SELECT p.id, p.name, p.revision, p.is_default, p.behavior_overrides_json
           FROM attendance_profiles p
           WHERE p.tenant_id=?1 AND p.id=?2 AND p.archived_at IS NULL`,
        )
        .bind(tenantId, DEFAULT_ATTENDANCE_PROFILE_ID)
        .first<{
          id: string;
          name: string;
          revision: number;
          is_default: number;
          behavior_overrides_json: string;
        }>();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    revision: row.revision,
    isDefault: row.is_default === 1,
    overrides: parseBehaviorOverrides(row.behavior_overrides_json),
  };
}
