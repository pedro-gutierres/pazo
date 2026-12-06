import { activePeopleCountSql, businessAddonsJsonSql, teamMemberHasWorkspaceSql } from '../account';
import { catalogItemsJsonSql } from '../catalog';
import { channelSettingsJsonSql, type SupportedChannel } from '../channels';
import { allRuleClosersActiveSql, channelRuleIdSql } from '../rules';
import { attendanceSelectionJsonSql } from '../app/attendance-selection';
import { businessAttendanceId } from '../app/attendance-selection-contract';
import { attendanceSettingsJsonSql } from './attendance-settings-repo';

const canManage = `(t.owner_user_id=?2 OR ${teamMemberHasWorkspaceSql('t', '?2', "'admin'")})`;
const sameConfig = () =>
  `t.business_profile IS ?3 AND ${catalogItemsJsonSql('t.id')} IS ?4 AND ${channelSettingsJsonSql('t.id')} IS ?5
    AND json_array(t.vertical,t.niche_template,${businessAddonsJsonSql('t.id')}) IS ?6
    AND (SELECT aa.agenda_ready_at FROM agenda_attendance aa WHERE aa.tenant_id=t.id) IS ?7
    AND (SELECT aa.schedule_mode FROM agenda_attendance aa WHERE aa.tenant_id=t.id) IS ?8
    AND ${attendanceSettingsJsonSql('t.id')} IS ?9
    AND (${attendanceSelectionJsonSql('t.id', 't.vertical')}) IS ?10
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
] as const;

export async function pauseChannelAttendance(
  db: D1Database,
  channel: SupportedChannel,
  tenantId: string,
  userId: number,
): Promise<boolean> {
  // Gatilhos ao pausar: `channel_cancel_paused_replies` cancela respostas pendentes e libera
  // cotas; `followup_whatsapp_account_guard` cancela follow-ups pendentes do WhatsApp.
  const result = await db
    .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
      WHERE tenant_id=?1 AND channel=?3 AND status='connected'
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND ${canManage})`)
    .bind(tenantId, userId, channel)
    .run();
  return Boolean(result.meta.changes);
}

/**
 * Peça de gravação do atendimento: desliga a IA dos canais indicados só se a gravação anterior
 * do mesmo lote alterou exatamente uma linha. `instagram`: id da conta, 'all' ou null.
 */
export function pauseChannelAiAfterStatement(
  db: D1Database,
  tenantId: string,
  target: { whatsapp: boolean; instagram: number | 'all' | null },
): D1PreparedStatement {
  return db
    .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
      WHERE tenant_id=?1 AND changes()=1 AND ((?2=1 AND channel='whatsapp' AND status='connected')
        OR (channel='instagram' AND (?3='all' OR id=?3)))`)
    .bind(tenantId, Number(target.whatsapp), target.instagram);
}

export async function enableChannelAttendance(
  db: D1Database,
  params: {
    channel: SupportedChannel;
    configuration: unknown[];
    connection: unknown[];
    ruleId: string;
    ruleUpdatedAt: string;
  },
): Promise<boolean> {
  const connectionStart = params.configuration.length + 1;
  const first = connectionStart + activationConnectionFields.length;
  const selectedRule =
    params.ruleId === businessAttendanceId
      ? '1'
      : `EXISTS (SELECT 1 FROM rules r WHERE r.tenant_id=t.id
    AND r.id=?${first + 1} AND r.updated_at=?${first + 2} AND r.id=${channelRuleIdSql(`?${first}`)}
    AND ${allRuleClosersActiveSql('r.steps_json', 't.id')})`;
  const sameConnection = activationConnectionFields
    .map((field, index) => `${field} IS ?${connectionStart + index}`)
    .join(' AND ');
  const result = await db
    .prepare(`UPDATE channel_accounts SET ai_enabled=1,ai_version=ai_version+1
      WHERE tenant_id=?1 AND channel=?${first} AND status='connected' AND ai_enabled=0 AND ${sameConnection}
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND ${canManage} AND ${sameConfig()} AND ${selectedRule})`)
    .bind(
      ...params.configuration,
      ...params.connection,
      params.channel,
      ...(params.ruleId === businessAttendanceId ? [] : [params.ruleId, params.ruleUpdatedAt]),
    )
    .run();
  return Boolean(result.meta.changes);
}
