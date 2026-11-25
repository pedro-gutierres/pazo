import { catalogReady, catalogSelection, serviceIds } from '../catalog';
import { listProfessionals } from './agenda';
import { getTenantConfig } from './business';
import { channelConfig } from '../channel-config';
import { funnelMeeting, type Funnel, type FunnelSummary, type ResolvedFunnel } from '../funnel-contract';
import { FunnelInputError, validateFunnelBehavior, validateFunnelDefinition } from '../funnel-validation';
import type { SupportedChannel } from '../channels';
import type { BotConfig } from '../types';

type FunnelRow = FunnelSummary & { active: number; steps_json: string; behavior_json: string; professional_active: number };

const summary = ({ id, name, objective_type, updated_at }: Omit<FunnelRow, 'steps_json' | 'behavior_json' | 'professional_active'>): FunnelSummary =>
  ({ id, name, objective_type, updated_at });
export const funnelSummary = ({ id, name, objective_type, updated_at }: Funnel): FunnelSummary =>
  ({ id, name, objective_type, updated_at });

function decode(row: FunnelRow): ResolvedFunnel {
  const definition = validateFunnelDefinition(row.objective_type, JSON.parse(row.steps_json), true);
  return { ...summary(row), ...definition, behavior: validateFunnelBehavior(JSON.parse(row.behavior_json)), professional_active: row.professional_active === 1 };
}

export async function listFunnels(db: D1Database, tenantId: string) {
  const { results } = await db.prepare('SELECT id,name,objective_type,active,updated_at FROM funnels WHERE tenant_id=?1 ORDER BY name COLLATE NOCASE,id')
    .bind(tenantId).all<Omit<FunnelRow, 'steps_json' | 'behavior_json' | 'professional_active'>>();
  return results.map(summary);
}

const meetingModeSql = `f.objective_type='qualify_handoff'
  AND json_extract(f.steps_json,'$.attendance_mode') IN ('local_agenda','local_agenda_with_room_link')`;
const assignedMeetingProfessionalSql = `CASE WHEN json_type(f.steps_json,'$.professional_ids')='array'
  THEN p.id IN (SELECT value FROM json_each(f.steps_json,'$.professional_ids'))
  ELSE (json_extract(f.steps_json,'$.professional_id') IS NULL OR p.id=json_extract(f.steps_json,'$.professional_id')) END`;

const rowWithProfessional = `SELECT f.*,EXISTS(SELECT 1 FROM professionals p WHERE p.tenant_id=f.tenant_id
  AND p.active=1 AND ${meetingModeSql} AND ${assignedMeetingProfessionalSql}) AS professional_active FROM funnels f`;

export const allFunnelClosersActiveSql = (steps: string, tenantId: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${steps},'$.professional_ids') closer WHERE NOT EXISTS (
    SELECT 1 FROM professionals p WHERE p.tenant_id=${tenantId} AND p.id=closer.value AND p.active=1))`;

export async function findFunnel(db: D1Database, tenantId: string, id: string) {
  const row = await db.prepare(`${rowWithProfessional} WHERE f.tenant_id=?1 AND f.id=?2`)
    .bind(tenantId, id).first<FunnelRow>();
  if (!row) return null;
  const funnel = decode(row);
  if (catalogSelection(funnel)) {
    const [config, professionals] = await Promise.all([
      getTenantConfig(db, tenantId), serviceIds(funnel) ? listProfessionals(db, tenantId, true) : undefined,
    ]);
    funnel.catalog_ready = Boolean(config && catalogReady(config, funnel, professionals));
  }
  return funnel;
}

export async function loadChannelFunnel(db: D1Database, tenantId: string, config: BotConfig, channel: SupportedChannel) {
  const id = channelConfig(config, channel).funnel_id;
  if (!id) return null;
  const funnel = await findFunnel(db, tenantId, id);
  return funnel;
}

export async function loadWorkspaceFunnels(db: D1Database, tenantId: string, config: BotConfig) {
  const whatsapp = channelConfig(config, 'whatsapp').funnel_id;
  const instagram = channelConfig(config, 'instagram').funnel_id;
  if (!whatsapp && !instagram) return { whatsapp: null, instagram: null };
  const first = whatsapp ? findFunnel(db, tenantId, whatsapp) : Promise.resolve(null);
  const second = instagram === whatsapp ? first : instagram ? findFunnel(db, tenantId, instagram) : Promise.resolve(null);
  const [wa, ig] = await Promise.all([first, second]);
  return { whatsapp: wa, instagram: ig };
}

export async function hasFunnelProfessional(db: D1Database, tenantId: string, funnel: Funnel) {
  const meeting = funnelMeeting(funnel);
  if (!meeting) return false;
  return Boolean(await db.prepare('SELECT 1 AS ok FROM professionals WHERE tenant_id=?1 AND id=?2 AND active=1')
    .bind(tenantId, meeting.professional_id).first('ok'));
}

export async function createFunnel(db: D1Database, tenantId: string, funnel: ResolvedFunnel, expectedConfig?: string) {
  const result = await db.prepare(`INSERT INTO funnels(id,tenant_id,name,objective_type,steps_json,active,created_at,updated_at,behavior_json)
    SELECT ?1,?2,?3,?4,?5,?6,?7,?7,?9
    WHERE (?8 IS NULL OR EXISTS (SELECT 1 FROM professionals WHERE tenant_id=?2 AND id=?8 AND active=1))
    AND ${allFunnelClosersActiveSql('?5', '?2')}
    AND (?10 IS NULL OR EXISTS (SELECT 1 FROM tenants WHERE id=?2 AND bot_config IS ?10))`)
    .bind(funnel.id, tenantId, funnel.name, funnel.objective_type, JSON.stringify(funnel.steps),
      1, funnel.updated_at, funnelMeeting(funnel)?.professional_id ?? null, JSON.stringify(funnel.behavior ?? {}), expectedConfig ?? null).run();
  if (!result.meta.changes) throw new FunnelInputError(expectedConfig ? 'O catálogo mudou. Revise a seleção.' : 'Escolha um profissional ativo deste negócio.', expectedConfig ? 409 : 400);
}

export function funnelReference(funnel?: ResolvedFunnel | null) {
  if (!funnel) return null;
  const base = [funnel.id, funnel.updated_at, funnel.professional_active] as const;
  return funnel.catalog_ready === undefined ? base : [...base, funnel.catalog_ready] as const;
}

export function funnelVersion(previous?: string) {
  const timestamp = previous ? Date.parse(previous.includes('T') ? previous : previous.replace(' ', 'T') + 'Z') : 0;
  return new Date(Math.max(Date.now(), timestamp + 1)).toISOString();
}

export const channelFunnelIdSql = (channel: string, config = 't.bot_config') =>
  `json_extract(${config},'$.channels.' || ${channel} || '.funnel_id')`;

export const funnelInUseSql = (config: string, id: string) =>
  `(${channelFunnelIdSql("'whatsapp'", config)} IS ${id} OR ${channelFunnelIdSql("'instagram'", config)} IS ${id})`;

export const funnelCanScheduleSql = (options: { channel: string; tenant: string; id: string; version: string; service?: string; professional?: string }) => {
  const { channel, tenant, id, version, service, professional } = options;
  return `EXISTS (SELECT 1 FROM funnels f WHERE f.tenant_id=${tenant}.id AND f.id=${id} AND f.updated_at=${version}
    AND f.id=${channelFunnelIdSql(channel, tenant + '.bot_config')}
    AND ((f.objective_type IN ('schedule_paid','schedule_free')
        ${service ? `AND ${service} IS NOT NULL AND (json_type(f.steps_json,'$.service_ids') IS NULL
          OR EXISTS(SELECT 1 FROM json_each(f.steps_json,'$.service_ids') WHERE value=${service}))` : ''})
      OR (${meetingModeSql}
        AND json_type(f.steps_json,'$.service_id')='text'
        AND EXISTS (SELECT 1 FROM professionals p WHERE p.tenant_id=f.tenant_id AND p.active=1
          AND ${assignedMeetingProfessionalSql}${professional ? ` AND p.id=${professional}` : ''})
        ${service ? `AND ${service}=json_extract(f.steps_json,'$.service_id')` : ''})))`;
};
