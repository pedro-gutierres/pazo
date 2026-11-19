import { PLANS, quotaContext, tenantOfferSelect, tenantOfferFrom } from '../plans';
import type { Tenant } from '../types';
import { parseWorkspaceModules } from '../workspace-modules';

export type Period = { start: string; end: string };
const saoPaulo = new Intl.DateTimeFormat('sv-SE', { timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit' });

export function civilDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const millis = Date.parse(value + 'T03:00:00Z');
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0,10)===value ? millis : null;
}

export function periodRange(period: string, now = Date.now()): Period | null {
  const day = saoPaulo.format(now);
  const today = civilDay(day)!;
  const month = civilDay(day.slice(0,7)+'-01')!;
  const lastMonth = new Date(month);
  lastMonth.setUTCMonth(lastMonth.getUTCMonth()-1);
  const starts: Record<string,number> = {
    today, '7d':today-6*86_400_000, '30d':today-29*86_400_000,
    this_month:month, last_month:lastMonth.getTime(),
  };
  if (!Object.hasOwn(starts,period)) return null;
  return { start:new Date(starts[period]).toISOString(), end:new Date(period==='last_month'?month:today+86_400_000).toISOString() };
}

const managed = `t.active=1 AND (
  t.owner_user_id=?1 OR EXISTS (SELECT 1 FROM workspace_members
    WHERE workspace_id=t.id AND user_id=?1 AND role IN ('owner','admin')))`;

type Scope = { userId: number } | { workspaceId: string };
function scopeQuery(scope: Scope) {
  return 'userId' in scope ? managed : 't.active=1 AND t.id=?1';
}
function scopeValue(scope: Scope) {
  return 'userId' in scope ? scope.userId : scope.workspaceId;
}

export type Metrics = {
  leads: number; paid: number; organic: number; rule: number; unattributed: number;
  appointments: number; confirmed: number; sales: number; revenue_cents: number;
  converted_leads: number; responses: number;
};
export const emptyMetrics = (): Metrics => ({
  leads:0, paid:0, organic:0, rule:0, unattributed:0, appointments:0, confirmed:0, sales:0,
  revenue_cents:0, converted_leads:0, responses:0,
});

const leadCtes = `cohort AS MATERIALIZED (
    SELECT c.id,c.tenant_id,c.crm_stage_id,c.lost_reason,c.attribution_source,c.attributed_at
    FROM conversations c JOIN scope s ON s.id=c.tenant_id
    WHERE unixepoch(c.crm_entered_at)>=unixepoch(?2) AND unixepoch(c.crm_entered_at)<unixepoch(?3)
  ), lead_attribution AS MATERIALIZED (
    SELECT c.*,
      coalesce(a.source_type, CASE WHEN c.attribution_source='organic' AND c.attributed_at<?3 THEN 'organic' END,
        'unattributed') AS origin,
      CASE WHEN a.source_type='meta_ctwa' THEN a.ad_source_id WHEN a.source_type='text_rule' THEN a.campaign_label END AS campaign
    FROM cohort c LEFT JOIN conversation_attributions a ON a.id=(
      SELECT ca.id FROM conversation_attributions ca
      WHERE ca.tenant_id=c.tenant_id AND ca.conversation_id=c.id AND ca.occurred_at>=?2 AND ca.occurred_at<?3
      ORDER BY ca.occurred_at,ca.id LIMIT 1)
  )`;

export async function aggregateMetrics(db: D1Database, scope: Scope, period: Period) {
  const { results } = await db.prepare(`WITH scope AS MATERIALIZED (SELECT t.id FROM tenants t WHERE ${scopeQuery(scope)}),
    ${leadCtes},
    leads AS (
      SELECT c.tenant_id,count(*) AS leads,sum(origin='meta_ctwa') AS paid,sum(origin='organic') AS organic,
        sum(origin='text_rule') AS rule,sum(origin='unattributed') AS unattributed,
        sum(EXISTS (SELECT 1 FROM conversation_conversions v WHERE v.tenant_id=c.tenant_id AND v.conversation_id=c.id
          AND v.created_at>=datetime(?2) AND v.created_at<datetime(?3))) AS converted_leads
      FROM lead_attribution c GROUP BY c.tenant_id
    ), bookings AS (
      SELECT a.tenant_id,count(*) AS total FROM appointments a JOIN scope s ON s.id=a.tenant_id
      WHERE a.created_at>=datetime(?2) AND a.created_at<datetime(?3) GROUP BY a.tenant_id
    ), confirmations AS (
      SELECT a.tenant_id,count(*) AS total FROM appointments a JOIN scope s ON s.id=a.tenant_id
      WHERE a.confirmed_at>=datetime(?2) AND a.confirmed_at<datetime(?3) GROUP BY a.tenant_id
    ), sales AS (
      SELECT v.tenant_id,count(*) AS total,sum(v.value_cents) AS cents FROM conversation_conversions v JOIN scope s ON s.id=v.tenant_id
      WHERE v.created_at>=datetime(?2) AND v.created_at<datetime(?3) GROUP BY v.tenant_id
    ), responses AS (
      SELECT u.tenant_id,sum(u.amount) AS total FROM plan_usage u JOIN scope s ON s.id=u.tenant_id
      WHERE u.metric='responses' AND u.status='completed' AND u.reserved_at>=?2 AND u.reserved_at<?3 GROUP BY u.tenant_id
    )
    SELECT s.id,coalesce(l.leads,0) AS leads,coalesce(l.paid,0) AS paid,coalesce(l.organic,0) AS organic,
      coalesce(l.rule,0) AS rule,coalesce(l.unattributed,0) AS unattributed,coalesce(l.converted_leads,0) AS converted_leads,
      coalesce(b.total,0) AS appointments,coalesce(c.total,0) AS confirmed,
      coalesce(v.total,0) AS sales,coalesce(v.cents,0) AS revenue_cents,coalesce(r.total,0) AS responses
    FROM scope s LEFT JOIN leads l ON l.tenant_id=s.id LEFT JOIN bookings b ON b.tenant_id=s.id
    LEFT JOIN confirmations c ON c.tenant_id=s.id LEFT JOIN sales v ON v.tenant_id=s.id LEFT JOIN responses r ON r.tenant_id=s.id`)
    .bind(scopeValue(scope),period.start,period.end).all<Metrics & { id: string }>();
  return new Map(results.map(({ id,...metrics }) => [id,metrics]));
}

export async function reportBreakdowns(db: D1Database, workspaceId: string, period: Period, campaigns: boolean, funnel: boolean) {
  type Count = { label: string; total: number };
  const dbQueries: D1PreparedStatement[] = [];
  if (campaigns) dbQueries.push(db.prepare(`WITH scope AS (SELECT id FROM tenants WHERE id=?1 AND active=1), ${leadCtes}
    SELECT '' AS label,count(*) AS total FROM lead_attribution WHERE campaign IS NOT NULL
    GROUP BY origin,campaign ORDER BY total DESC,origin,campaign LIMIT 10`).bind(workspaceId,period.start,period.end));
  if (funnel) dbQueries.push(db.prepare(`WITH scope AS (SELECT id FROM tenants WHERE id=?1 AND active=1), ${leadCtes}
    SELECT CASE WHEN s.kind='won' THEN 'Fechado' WHEN s.kind='lost' THEN 'Perdido'
      WHEN s.is_default_initial=1 THEN 'Novo' WHEN s.is_system_booking=1 THEN 'Agendado'
      ELSE 'Em andamento' END AS label,count(*) AS total FROM cohort c
    LEFT JOIN crm_effective_stages effective ON effective.conversation_id=c.id
    LEFT JOIN crm_stages s ON s.id=effective.stage_id AND s.tenant_id=c.tenant_id
    GROUP BY label ORDER BY label`).bind(workspaceId,period.start,period.end),
  db.prepare(`WITH scope AS (SELECT id FROM tenants WHERE id=?1 AND active=1), ${leadCtes}
    SELECT CASE WHEN c.lost_reason IN ('Preço','Sem resposta','Fechou com concorrente','Fora do perfil')
      THEN c.lost_reason ELSE 'Outros' END AS label,count(*) AS total
    FROM cohort c JOIN crm_effective_stages s ON s.conversation_id=c.id AND s.kind='lost'
    GROUP BY label ORDER BY total DESC,label`).bind(workspaceId,period.start,period.end));
  const result = await Promise.all(dbQueries.map(query => query.all<Count>()));
  return {
    campaigns:campaigns ? result[0].results.map((row,index) => ({ ...row,label:'Campanha '+(index+1) })) : [],
    funnel:funnel ? result[campaigns?1:0].results : [],
    losses:funnel ? result[campaigns?2:1].results : [],
  };
}

function responseWindow(tenant: Tenant, now: number) {
  const { limits,window,paidWindow,graceFrom,graceEnd } = quotaContext(tenant,now);
  const graceOnly = Boolean(graceEnd && limits.responses===null);
  return { id:tenant.id, base:paidWindow.key, carry:paidWindow.carry, grace:graceFrom, graceOnly,
    limit:graceOnly ? PLANS.free.responses : limits.responses, reset_at:graceEnd ? null : window.resetAt };
}

const windowFilter = (alias: string) => `((${alias}.graceOnly=0 AND
  (p.month IN (${alias}.base,${alias}.carry) OR (length(p.month)=7 AND p.reserved_at>=${alias}.base)))
  OR p.reserved_at>=${alias}.grace)`;

type InstagramHealth = { status: 'connected' | 'disconnected' | 'error'; updated_at: string | null };
type OverviewTenant = Tenant & { instagram_status: InstagramHealth['status'] | null; instagram_updated_at: string | null };

export async function agencyOverview(db: D1Database, userId: number, period: Period, now: number, workspaceId?: string) {
  const [workspaces,metrics] = await Promise.all([
    db.prepare(`SELECT ${tenantOfferSelect}, ig.status AS instagram_status, ig.updated_at AS instagram_updated_at
      ${tenantOfferFrom}
      LEFT JOIN channel_accounts ig ON ig.id=(
        SELECT a.id FROM channel_accounts a WHERE a.tenant_id=tenants.id AND a.channel='instagram'
        ORDER BY (a.status='connected') DESC,a.updated_at DESC,a.id DESC LIMIT 1)
      WHERE ${managed.replaceAll(/\bt\./g,'tenants.')} ${workspaceId ? 'AND tenants.id=?2' : ''}
      ORDER BY tenants.name COLLATE NOCASE,tenants.id`).bind(...(workspaceId ? [userId,workspaceId] : [userId])).all<OverviewTenant>(),
    aggregateMetrics(db,workspaceId ? {workspaceId} : {userId},period),
  ]);
  const owned = !workspaceId && workspaces.results.find(row => row.owner_user_id===userId);
  const accountWindow = owned ? responseWindow(owned,now) : null;
  const usageWindows = workspaces.results.map(tenant => responseWindow(tenant,now));
  const workspaceUsage = db.prepare(`WITH windows AS (
    SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.base') AS base,json_extract(value,'$.carry') AS carry,
      json_extract(value,'$.grace') AS grace,json_extract(value,'$.graceOnly') AS graceOnly FROM json_each(?1))
    SELECT w.id,coalesce(sum(p.amount),0) AS used FROM windows w
    LEFT JOIN plan_usage p ON p.tenant_id=w.id AND p.metric='responses' AND p.status<>'released' AND ${windowFilter('w')} GROUP BY w.id`)
    .bind(JSON.stringify(usageWindows));
  const accountUsage = db.prepare(`WITH w AS (SELECT ?2 AS base,?3 AS carry,?4 AS grace,?5 AS graceOnly)
    SELECT coalesce(sum(p.amount),0) AS used FROM plan_usage p CROSS JOIN w
    WHERE p.metric='responses' AND p.status<>'released' AND ${windowFilter('w')} AND (
      p.user_id=?1 OR (p.user_id IS NULL AND EXISTS(SELECT 1 FROM tenants WHERE id=p.tenant_id AND owner_user_id=?1)))`)
    .bind(userId,accountWindow?.base ?? null,accountWindow?.carry ?? null,accountWindow?.grace ?? null,Number(accountWindow?.graceOnly ?? false));
  const [perWorkspaceUsage,accountUsed] = await Promise.all([workspaceUsage.all<{id:string;used:number}>(),accountWindow ? accountUsage.first<number>('used') : null]);
  const usage = new Map(perWorkspaceUsage.results.map(row => [row.id,row.used]));
  const totals = emptyMetrics();
  const rows = workspaces.results.map((tenant,index) => {
    const owns = tenant.owner_user_id===userId;
    const used = usage.get(tenant.id) ?? 0;
    const limit = tenant.monthly_responses_limit ?? null;
    const health = tenant.wa_health_error==='manual_disconnect' || !tenant.phone_number_id.startsWith('unconfigured:')
      ? tenant.wa_health_status : 'unconfigured';
    const rowMetrics = metrics.get(tenant.id) ?? emptyMetrics();
    for (const key of Object.keys(totals) as (keyof Metrics)[]) totals[key] += rowMetrics[key];
    return { slug:tenant.slug || tenant.id, name:tenant.name, owns, metrics:rowMetrics,
      agenda:parseWorkspaceModules(tenant).agenda,
      whatsapp:health, health_updated_at:tenant.wa_health_updated_at,
      instagram:tenant.instagram_status ?? 'unconfigured', instagram_updated_at:tenant.instagram_updated_at,
      ai_paused:tenant.operational_enabled!==1,
      quota:{ limit,used,reset_at:usageWindows[index].reset_at,
        state:limit===null?'ok':used>=limit?'exhausted':used>=limit*0.8?'warning':'ok' } };
  });
  const used = Number(accountUsed ?? 0);
  const pool = accountWindow ? { used,limit:accountWindow.limit,reset_at:accountWindow.reset_at,
    available:accountWindow.limit===null ? null : Math.max(0,accountWindow.limit-used),
    allocated:rows.reduce((sum,row) => sum+(row.owns ? row.quota.limit ?? 0 : 0),0) } : null;
  const alerts = [
    ...rows.flatMap(row => (['whatsapp','instagram'] as const).flatMap(channel => {
      const kind = row[channel];
      return kind === 'disconnected' || kind === 'error' ? [{ slug:row.slug,kind,channel }] : [];
    })),
    ...rows.filter(row => row.quota.state==='exhausted').map(row => ({ slug:row.slug, kind:'exhausted' })),
    ...rows.filter(row => row.quota.state==='warning').map(row => ({ slug:row.slug, kind:'warning' })),
  ];
  return { period,totals,pool,workspaces:rows,alerts };
}
