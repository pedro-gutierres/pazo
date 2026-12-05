import { teamMemberHasWorkspaceSql } from '../account';
import type { SupportedChannel } from '../channels';
import { allRuleClosersActiveSql, channelRuleIdSql } from '../rules';

const canManage = `(t.owner_user_id=?2 OR ${teamMemberHasWorkspaceSql('t', '?2', "'admin'")})`;
const sameConfig = `t.bot_config IS ?3 AND t.modules_json IS ?4 AND t.agenda_ready_at IS ?5 AND t.schedule_mode IS ?6`;

export async function pauseChannelAttendance(
  db: D1Database,
  channel: SupportedChannel,
  tenantId: string,
  userId: number,
): Promise<boolean> {
  // Gatilhos ao pausar: `whatsapp_cancel_paused_replies` / `instagram_cancel_paused_replies` cancelam
  // respostas pendentes e liberam cotas; `followup_workspace_guard` cancela follow-ups pendentes.
  const result =
    channel === 'whatsapp'
      ? await db
          .prepare(`UPDATE tenants AS t SET whatsapp_ai_enabled=0,whatsapp_ai_version=whatsapp_ai_version+1
            WHERE t.id=?1 AND t.active=1 AND ${canManage}`)
          .bind(tenantId, userId)
          .run()
      : await db
          .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
            WHERE tenant_id=?1 AND channel='instagram' AND status='connected'
            AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND ${canManage})`)
          .bind(tenantId, userId)
          .run();
  return Boolean(result.meta.changes);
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
  const first = 7 + params.connection.length;
  const selectedRule = `EXISTS (SELECT 1 FROM rules r WHERE r.tenant_id=t.id
    AND r.id=?${first} AND r.updated_at=?${first + 1} AND r.id=${channelRuleIdSql(params.channel === 'whatsapp' ? "'whatsapp'" : "'instagram'")}
    AND ${allRuleClosersActiveSql('r.steps_json', 't.id')})`;
  const values = [
    ...params.configuration,
    ...params.connection,
    params.ruleId,
    params.ruleUpdatedAt,
  ];
  const result =
    params.channel === 'whatsapp'
      ? await db
          .prepare(`UPDATE tenants AS t SET whatsapp_ai_enabled=1,whatsapp_ai_version=whatsapp_ai_version+1
          WHERE t.id=?1 AND t.active=1 AND ${canManage} AND ${sameConfig}
          AND phone_number_id IS ?7 AND waba_id IS ?8 AND access_token_enc IS ?9 AND whatsapp_diagnosed_at IS ?10
          AND wa_health_status IS ?11 AND whatsapp_ai_version=?12 AND whatsapp_ai_enabled=0
          AND wa_display_phone IS ?13 AND wa_verified_name IS ?14 AND ${selectedRule}`)
          .bind(...values)
          .run()
      : await db
          .prepare(`UPDATE channel_accounts SET ai_enabled=1,ai_version=ai_version+1
          WHERE tenant_id=?1 AND channel='instagram' AND status='connected' AND ai_enabled=0
          AND id=?7 AND connection_version=?8 AND access_token_enc IS ?9 AND ai_version=?10 AND username IS ?11 AND display_name IS ?12
          AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND ${canManage} AND ${sameConfig} AND ${selectedRule})`)
          .bind(...values)
          .run();
  return Boolean(result.meta.changes);
}
