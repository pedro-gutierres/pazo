import type { SupportedChannel } from '../channels';
import { getTenantById } from '../account';
import { jsonResponse, readJsonBody } from '../shared/http';
import { attendanceActivationBody } from './activation-contract';
import { loadWorkspaceAccess, publicWorkspaceAccess } from '../account/onboarding';
import { instagramAccountForWorkspace, type InstagramAccount } from '../channels';
import { tenantConfig } from '../account/access';
import {
  allRuleClosersActiveSql,
  channelRuleIdSql,
  ruleReference,
  loadWorkspaceRules,
} from '../rules/repository';
import { teamMemberHasWorkspaceSql } from '../account/team-access';
import type { Env, Tenant } from '../shared/types';

const noStore = { 'cache-control': 'no-store' };
const canManage = `(t.owner_user_id=?2 OR ${teamMemberHasWorkspaceSql('t', '?2', "'admin'")})`;
const sameConfig = `t.bot_config IS ?3 AND t.modules_json IS ?4 AND t.agenda_ready_at IS ?5 AND t.schedule_mode IS ?6`;

function connectionSnapshot(
  tenant: Tenant,
  instagram: InstagramAccount | null,
  channel: SupportedChannel,
) {
  if (channel === 'whatsapp')
    return [
      tenant.phone_number_id,
      tenant.waba_id,
      tenant.access_token_enc,
      tenant.whatsapp_diagnosed_at ?? null,
      tenant.wa_health_status ?? 'unknown',
      tenant.whatsapp_ai_version ?? 0,
      tenant.wa_display_phone ?? null,
      tenant.wa_verified_name ?? null,
    ];
  return instagram
    ? [
        instagram.id,
        instagram.connection_version,
        instagram.access_token_enc,
        instagram.ai_version,
        instagram.username,
        instagram.display_name,
      ]
    : [];
}

async function reviewId(
  channel: SupportedChannel,
  configuration: unknown[],
  connection: unknown[],
) {
  const bytes = new TextEncoder().encode(JSON.stringify([channel, configuration, connection]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function handleAttendanceActivation(
  request: Request,
  env: Env,
  tenant: Tenant,
  userId: number,
) {
  const reviewing = request.method === 'GET';
  if (!reviewing && request.method !== 'POST')
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  const body = reviewing ? null : await readJsonBody(request, attendanceActivationBody, 32 * 1024);
  const channel = reviewing ? new URL(request.url).searchParams.get('channel') : body?.channel;
  if (
    (channel !== 'whatsapp' && channel !== 'instagram') ||
    (!reviewing && body?.enabled === undefined)
  ) {
    return jsonResponse({ error: 'Informe um canal e uma ação válidos.' }, 400);
  }

  const [instagram, rules] = await Promise.all([
    instagramAccountForWorkspace(env.DB, tenant.id),
    loadWorkspaceRules(env.DB, tenant.id, tenantConfig(tenant)),
  ]);
  const access = publicWorkspaceAccess(tenant, instagram, rules);
  const state = access.channels[channel];
  const conflicts = (updated = access) =>
    jsonResponse(
      {
        error: 'A configuração do canal mudou. Confira os requisitos e tente ativar novamente.',
        access: updated,
      },
      409,
      noStore,
    );
  const refreshAccess = async () =>
    loadWorkspaceAccess(env.DB, (await getTenantById(env.DB, tenant.id)) ?? tenant);

  if (body?.enabled === false) {
    // Gatilhos ao pausar: `whatsapp_cancel_paused_replies` / `instagram_cancel_paused_replies` cancelam
    // respostas pendentes e liberam cotas; `followup_workspace_guard` cancela follow-ups pendentes.
    const result =
      channel === 'whatsapp'
        ? await env.DB.prepare(`UPDATE tenants AS t SET whatsapp_ai_enabled=0,whatsapp_ai_version=whatsapp_ai_version+1
          WHERE t.id=?1 AND t.active=1 AND ${canManage}`)
            .bind(tenant.id, userId)
            .run()
        : await env.DB.prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
          WHERE tenant_id=?1 AND channel='instagram' AND status='connected'
          AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND ${canManage})`)
            .bind(tenant.id, userId)
            .run();
    const updated = await refreshAccess();
    if (!result.meta.changes && updated.channels[channel].enabled) return conflicts(updated);
    return jsonResponse({ success: true, access: updated }, 200, noStore);
  }

  const rule = rules[channel];
  if (!access.can_prepare || !state.ready || state.enabled || !rule) return conflicts();
  const configuration = [
    tenant.id,
    userId,
    tenant.bot_config,
    tenant.modules_json ?? null,
    tenant.agenda_ready_at ?? null,
    tenant.schedule_mode ?? null,
  ];
  const connection = connectionSnapshot(tenant, instagram, channel);
  const id = await reviewId(channel, [...configuration, ruleReference(rule)], connection);
  if (reviewing) return jsonResponse({ access, review: { channel, id } }, 200, noStore);
  if (body?.reviewId !== id) return conflicts();

  const first = 7 + connection.length;
  const selectedRule = `EXISTS (SELECT 1 FROM rules r WHERE r.tenant_id=t.id
    AND r.id=?${first} AND r.updated_at=?${first + 1} AND r.id=${channelRuleIdSql(channel === 'whatsapp' ? "'whatsapp'" : "'instagram'")}
    AND ${allRuleClosersActiveSql('r.steps_json', 't.id')})`;
  const values = [...configuration, ...connection, rule.id, rule.updated_at];
  const result =
    channel === 'whatsapp'
      ? await env.DB.prepare(`UPDATE tenants AS t SET whatsapp_ai_enabled=1,whatsapp_ai_version=whatsapp_ai_version+1
        WHERE t.id=?1 AND t.active=1 AND ${canManage} AND ${sameConfig}
        AND phone_number_id IS ?7 AND waba_id IS ?8 AND access_token_enc IS ?9 AND whatsapp_diagnosed_at IS ?10
        AND wa_health_status IS ?11 AND whatsapp_ai_version=?12 AND whatsapp_ai_enabled=0
        AND wa_display_phone IS ?13 AND wa_verified_name IS ?14 AND ${selectedRule}`)
          .bind(...values)
          .run()
      : await env.DB.prepare(`UPDATE channel_accounts SET ai_enabled=1,ai_version=ai_version+1
        WHERE tenant_id=?1 AND channel='instagram' AND status='connected' AND ai_enabled=0
        AND id=?7 AND connection_version=?8 AND access_token_enc IS ?9 AND ai_version=?10 AND username IS ?11 AND display_name IS ?12
        AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND ${canManage} AND ${sameConfig} AND ${selectedRule})`)
          .bind(...values)
          .run();
  const updated = await refreshAccess();
  if (!result.meta.changes) return conflicts(updated);
  return jsonResponse({ success: true, access: updated }, 200, noStore);
}
