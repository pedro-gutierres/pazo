import { channelConfig } from '../channel-config';
import { funnelMeeting, type Funnel, type FunnelSummary, type ResolvedFunnel } from '../funnel-contract';
import { FunnelInputError, validateFunnelBehavior, validateFunnelDefinition } from '../funnel-validation';
import type { SupportedChannel } from '../channels';
import type { BotConfig } from '../types';

type FunnelRow = Omit<FunnelSummary, 'active'> & { active: number; steps_json: string; behavior_json: string; professional_active: number };

const summary = ({ id, name, active, objective_type, updated_at }: Omit<FunnelRow, 'steps_json' | 'behavior_json' | 'professional_active'>): FunnelSummary =>
  ({ id, name, active: active === 1, objective_type, updated_at });
export const funnelSummary = ({ id, name, active, objective_type, updated_at }: Funnel): FunnelSummary =>
  ({ id, name, active, objective_type, updated_at });

function decode(row: FunnelRow): ResolvedFunnel {
  const definition = validateFunnelDefinition(row.objective_type, JSON.parse(row.steps_json));
  return { ...summary(row), ...definition, behavior: validateFunnelBehavior(JSON.parse(row.behavior_json)), professional_active: row.professional_active === 1 };
}

export async function listFunnels(db: D1Database, tenantId: string) {
  const { results } = await db.prepare('SELECT id,name,objective_type,active,updated_at FROM funnels WHERE tenant_id=?1 ORDER BY active DESC,name COLLATE NOCASE,id')
    .bind(tenantId).all<Omit<FunnelRow, 'steps_json' | 'behavior_json' | 'professional_active'>>();
  return results.map(summary);
}

const rowWithProfessional = `SELECT f.*,EXISTS(SELECT 1 FROM professionals p WHERE p.tenant_id=f.tenant_id
  AND p.id=json_extract(f.steps_json,'$.professional_id') AND p.active=1) AS professional_active FROM funnels f`;

export async function findFunnel(db: D1Database, tenantId: string, id: string) {
  const row = await db.prepare(`${rowWithProfessional} WHERE f.tenant_id=?1 AND f.id=?2`)
    .bind(tenantId, id).first<FunnelRow>();
  return row ? decode(row) : null;
}

export async function loadChannelFunnel(db: D1Database, tenantId: string, config: BotConfig, channel: SupportedChannel) {
  const id = channelConfig(config, channel).funnel_id;
  if (!id) return null;
  const funnel = await findFunnel(db, tenantId, id);
  return funnel?.active ? funnel : null;
}

export async function loadWorkspaceFunnels(db: D1Database, tenantId: string, config: BotConfig) {
  const whatsapp = channelConfig(config, 'whatsapp').funnel_id;
  const instagram = channelConfig(config, 'instagram').funnel_id;
  if (!whatsapp && !instagram) return { whatsapp: null, instagram: null };
  const { results } = await db.prepare(`${rowWithProfessional} WHERE f.tenant_id=?1 AND f.active=1 AND f.id IN (?2,?3)`)
    .bind(tenantId, whatsapp ?? null, instagram ?? null).all<FunnelRow>();
  const funnels = results.map(decode);
  return { whatsapp: funnels.find(item => item.id === whatsapp) ?? null, instagram: funnels.find(item => item.id === instagram) ?? null };
}

export async function hasFunnelProfessional(db: D1Database, tenantId: string, funnel: Funnel) {
  const meeting = funnelMeeting(funnel);
  if (!meeting) return false;
  return Boolean(await db.prepare('SELECT 1 AS ok FROM professionals WHERE tenant_id=?1 AND id=?2 AND active=1')
    .bind(tenantId, meeting.professional_id).first('ok'));
}

export async function createFunnel(db: D1Database, tenantId: string, funnel: ResolvedFunnel) {
  const result = await db.prepare(`INSERT INTO funnels(id,tenant_id,name,objective_type,steps_json,active,created_at,updated_at,behavior_json)
    SELECT ?1,?2,?3,?4,?5,?6,?7,?7,?9
    WHERE ?8 IS NULL OR EXISTS (SELECT 1 FROM professionals WHERE tenant_id=?2 AND id=?8 AND active=1)`)
    .bind(funnel.id, tenantId, funnel.name, funnel.objective_type, JSON.stringify(funnel.steps),
      +funnel.active, funnel.updated_at, funnelMeeting(funnel)?.professional_id ?? null, JSON.stringify(funnel.behavior ?? {})).run();
  if (!result.meta.changes) throw new FunnelInputError('Escolha um profissional ativo deste negócio.');
}

export function funnelReference(funnel?: ResolvedFunnel | null) {
  return funnel ? [funnel.id, funnel.updated_at, funnel.professional_active] as const : null;
}

export function funnelVersion(previous?: string) {
  const timestamp = previous ? Date.parse(previous.includes('T') ? previous : previous.replace(' ', 'T') + 'Z') : 0;
  return new Date(Math.max(Date.now(), timestamp + 1)).toISOString();
}

export const channelFunnelIdSql = (channel: string, config = 't.bot_config') =>
  `json_extract(${config},'$.channels.' || ${channel} || '.funnel_id')`;

export const funnelInUseSql = (config: string, id: string) =>
  `(${channelFunnelIdSql("'whatsapp'", config)} IS ${id} OR ${channelFunnelIdSql("'instagram'", config)} IS ${id})`;

export const funnelCanScheduleSql = (options: { channel: string; tenant: string; id: string; version: string; kind?: string; professional?: string; duration?: string }) => {
  const { channel, tenant, id, version, kind, professional, duration } = options;
  return `EXISTS (SELECT 1 FROM funnels f WHERE f.tenant_id=${tenant}.id AND f.active=1 AND f.id=${id} AND f.updated_at=${version}
    AND f.id=${channelFunnelIdSql(channel, tenant + '.bot_config')}
    AND ((f.objective_type IN ('schedule_paid','schedule_free')${kind ? ` AND ${kind}='service'` : ''})
      OR (f.objective_type='qualify_handoff' AND json_extract(f.steps_json,'$.attendance_mode') IN ('local_agenda','local_agenda_with_room_link')
        AND EXISTS (SELECT 1 FROM professionals p WHERE p.tenant_id=f.tenant_id AND p.active=1
          AND p.id=json_extract(f.steps_json,'$.professional_id'))
        ${kind ? ` AND ${kind}='closer_meeting' AND ${professional}=json_extract(f.steps_json,'$.professional_id')
          AND ${duration}=json_extract(f.steps_json,'$.duration')` : ''})))`;
};
