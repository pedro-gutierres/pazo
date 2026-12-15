import {
  activePeopleCountSql,
  businessKindJsonSql,
  teamMemberHasWorkspaceSql,
} from '../../account';
import { catalogItemsJsonSql } from '../../catalog';
import { channelSettingsJsonSql, type SupportedChannel } from '../../channels';
import { allRuleClosersActiveSql, profileRuleIdSql } from '../../rules';
import { businessAttendanceId } from '../../shared/vertical-contract';
import { attendanceSettingsJsonSql } from './attendance-settings-repo';

const canManage = `(t.owner_user_id=?2 OR ${teamMemberHasWorkspaceSql('t', '?2', "'admin'")})`;
const sameConfig = (attendanceSelectionSql: string) =>
  `t.business_profile IS ?3 AND ${catalogItemsJsonSql('t.id')} IS ?4 AND ${channelSettingsJsonSql('t.id')} IS ?5
    AND ${businessKindJsonSql('t')} IS ?6
    AND (SELECT ac.agenda_ready_at FROM agenda_config ac WHERE ac.tenant_id=t.id) IS ?7
    AND (SELECT ac.schedule_mode FROM agenda_config ac WHERE ac.tenant_id=t.id) IS ?8
    AND ${attendanceSettingsJsonSql('t.id')} IS ?9
    AND (${attendanceSelectionSql}) IS ?10
    AND ${activePeopleCountSql('t.id')} IS ?11`;

/** Campos da conta conectada que a revisão de ativação compara antes de ligar a IA. */
export const activationConnectionFields = [
  'id',
  'connection_version',
  'access_token_enc',
  'ai_version',
  'username',
  'display_name',
  'diagnosed_at',
  'health_status',
  'waba_id',
  'metadata_json',
] as const;

export async function pauseAccountAttendance(
  db: D1Database,
  tenantId: string,
  userId: number,
  channelAccountId: number,
  expectedConnectionVersion: number,
  expectedAiVersion: number,
): Promise<boolean> {
  // Gatilhos ao pausar: `channel_cancel_paused_replies` cancela respostas pendentes e libera
  // cotas; `followup_whatsapp_account_guard` cancela follow-ups pendentes da conta.
  const result = await db
    .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
      WHERE tenant_id=?1 AND id=?3 AND status='connected' AND ai_enabled=1
        AND connection_version=?4 AND ai_version=?5
        AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND ${canManage})`)
    .bind(tenantId, userId, channelAccountId, expectedConnectionVersion, expectedAiVersion)
    .run();
  return Boolean(result.meta.changes);
}

export async function enableAccountAttendance(
  db: D1Database,
  params: {
    channel: SupportedChannel;
    channelAccountId: number;
    attendanceId: string;
    profileRevision: number;
    bindingRevision: number;
    configuration: unknown[];
    connection: unknown[];
    ruleId: string;
    ruleUpdatedAt: string;
    attendanceSelectionSql: string;
  },
): Promise<boolean> {
  const connectionStart = params.configuration.length + 1;
  const first = connectionStart + activationConnectionFields.length;
  const bindingGuard = `EXISTS (SELECT 1 FROM attendance_bindings b WHERE b.tenant_id=t.id AND b.channel_account_id=?${first + 1} AND b.attendance_id=?${first + 2} AND b.revision=?${first + 4})`;
  const profileGuard = `EXISTS (SELECT 1 FROM attendance_profiles p WHERE p.tenant_id=t.id AND p.id=?${first + 2} AND p.revision=?${first + 3} AND p.archived_at IS NULL)`;
  const selectedRule =
    params.ruleId === businessAttendanceId
      ? '1'
      : `EXISTS (SELECT 1 FROM rules r WHERE r.tenant_id=t.id
    AND r.id=?${first + 5} AND r.updated_at=?${first + 6}
    AND r.id=${profileRuleIdSql(`?${first + 2}`, 't.id')}
    AND ${allRuleClosersActiveSql('r.steps_json', 't.id')})`;
  const sameConnection = activationConnectionFields
    .map((field, index) => `${field} IS ?${connectionStart + index}`)
    .join(' AND ');
  const result = await db
    .prepare(`UPDATE channel_accounts SET ai_enabled=1,ai_version=ai_version+1
      WHERE tenant_id=?1 AND id=?${first + 1} AND channel=?${first} AND status='connected' AND ai_enabled=0 AND ${sameConnection}
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND ${canManage}
        AND ${sameConfig(params.attendanceSelectionSql)}
        AND ${profileGuard} AND ${bindingGuard} AND ${selectedRule})`)
    .bind(
      ...params.configuration,
      ...params.connection,
      params.channel,
      params.channelAccountId,
      params.attendanceId,
      params.profileRevision,
      params.bindingRevision,
      ...(params.ruleId === businessAttendanceId ? [] : [params.ruleId, params.ruleUpdatedAt]),
    )
    .run();
  return Boolean(result.meta.changes);
}
