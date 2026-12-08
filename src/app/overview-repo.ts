import { pendingAttendanceCountSql } from '../agenda';
import { agendaLocalMinute } from '../agenda';
import { PLANS, quotaContext, tenantOfferSelect, tenantOfferFrom } from '../billing';
import {
  emptyWorkspaceSql,
  activePeopleCountSql,
  businessAddonsJsonSql,
  parseBusinessAddons,
  teamStructureForPeople,
  parseWorkspaceModules,
  teamMemberHasWorkspaceSql,
  parseTenantConfig,
  workspaceSettingsMissing,
  type RequestPortalContext,
} from '../account';
import type { TenantRow } from '../shared/types';
import type { Overview, OverviewMetrics, OverviewPeriod } from './overview-contract';
import { listVerticals } from './verticals-registry';

type Period = OverviewPeriod;

function managedScope(
  alias: string,
  userIdParam: string,
  portal?: RequestPortalContext,
  extraStartIndex = 2,
): { sql: string; binds: unknown[] } {
  if (portal?.kind === 'team') {
    const ownerIdx = `?${extraStartIndex}`;
    const teamIdx = `?${extraStartIndex + 1}`;
    return {
      sql: `${alias}.active=1 AND ${alias}.owner_user_id=${ownerIdx} AND (${alias}.owner_user_id=${userIdParam} OR ${teamMemberHasWorkspaceSql(alias, userIdParam, "'admin'", teamIdx)})`,
      binds: [portal.team.owner_user_id, portal.team.id],
    };
  }
  return {
    sql: `${alias}.active=1 AND ${alias}.owner_user_id=${userIdParam}`,
    binds: [],
  };
}

type Metrics = OverviewMetrics;
const emptyMetrics = (): Metrics => ({
  leads: 0,
  paid: 0,
  organic: 0,
  rule: 0,
  unattributed: 0,
  appointments: 0,
  confirmed: 0,
  sales: 0,
  revenue_cents: 0,
  converted_leads: 0,
  responses: 0,
  orders: 0,
  orders_preparing: 0,
  orders_revenue_cents: 0,
  orders_avg_prep_minutes: 0,
});

const leadCtes = `cohort AS MATERIALIZED (
    SELECT c.id,c.tenant_id,c.attribution_source,c.attributed_at
    FROM conversations c JOIN scope s ON s.id=c.tenant_id
    WHERE unixepoch(c.crm_entered_at)>=unixepoch(?2) AND unixepoch(c.crm_entered_at)<unixepoch(?3)
  ), lead_attribution AS MATERIALIZED (
    SELECT c.*,
      coalesce(a.source_type, CASE WHEN c.attribution_source='organic' AND c.attributed_at<?3 THEN 'organic' END,
        'unattributed') AS origin
    FROM cohort c LEFT JOIN conversation_attributions a ON a.id=(
      SELECT ca.id FROM conversation_attributions ca
      WHERE ca.tenant_id=c.tenant_id AND ca.conversation_id=c.id AND ca.occurred_at>=?2 AND ca.occurred_at<?3
      ORDER BY ca.occurred_at,ca.id LIMIT 1)
  )`;

export async function aggregateMetrics(
  db: D1Database,
  userId: number,
  period: Period,
  portal?: RequestPortalContext,
) {
  const scope = managedScope('t', '?1', portal, 4);
  const { results } = await db
    .prepare(`WITH scope AS MATERIALIZED (SELECT t.id FROM tenants t WHERE ${scope.sql}),
    ${leadCtes},
    leads AS (
      SELECT c.tenant_id,count(*) AS leads,sum(origin IN ('meta_ctwa','meta_instagram')) AS paid,sum(origin='organic') AS organic,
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
    ), order_stats AS (
      SELECT o.tenant_id,
        sum(CASE WHEN o.status<>'canceled' AND o.created_at>=datetime(?2) AND o.created_at<datetime(?3) THEN 1 ELSE 0 END) AS orders,
        sum(CASE WHEN o.status IN ('new','preparing') THEN 1 ELSE 0 END) AS orders_preparing,
        sum(CASE WHEN o.status<>'canceled' AND o.created_at>=datetime(?2) AND o.created_at<datetime(?3) THEN o.total_cents ELSE 0 END) AS orders_revenue_cents,
        coalesce(round(avg(CASE WHEN o.completed_at IS NOT NULL AND o.created_at>=datetime(?2) AND o.created_at<datetime(?3)
          THEN (unixepoch(o.completed_at)-unixepoch(o.created_at))/60.0 END)),0) AS orders_avg_prep_minutes
      FROM orders o JOIN scope s ON s.id=o.tenant_id GROUP BY o.tenant_id
    )
    SELECT s.id,coalesce(l.leads,0) AS leads,coalesce(l.paid,0) AS paid,coalesce(l.organic,0) AS organic,
      coalesce(l.rule,0) AS rule,coalesce(l.unattributed,0) AS unattributed,coalesce(l.converted_leads,0) AS converted_leads,
      coalesce(b.total,0) AS appointments,coalesce(c.total,0) AS confirmed,
      coalesce(v.total,0) AS sales,coalesce(v.cents,0) AS revenue_cents,coalesce(r.total,0) AS responses,
      coalesce(os.orders,0) AS orders,coalesce(os.orders_preparing,0) AS orders_preparing,
      coalesce(os.orders_revenue_cents,0) AS orders_revenue_cents,coalesce(os.orders_avg_prep_minutes,0) AS orders_avg_prep_minutes
    FROM scope s LEFT JOIN leads l ON l.tenant_id=s.id LEFT JOIN bookings b ON b.tenant_id=s.id
    LEFT JOIN confirmations c ON c.tenant_id=s.id LEFT JOIN sales v ON v.tenant_id=s.id LEFT JOIN responses r ON r.tenant_id=s.id
    LEFT JOIN order_stats os ON os.tenant_id=s.id`)
    .bind(userId, period.start, period.end, ...scope.binds)
    .all<Metrics & { id: string }>();
  return new Map(results.map(({ id, ...metrics }) => [id, metrics]));
}

function responseWindow(tenant: TenantRow, now: number) {
  const { limits, window, paidWindow, graceFrom, graceEnd } = quotaContext(tenant, now);
  const graceOnly = Boolean(graceEnd && limits.responses === null);
  return {
    id: tenant.id,
    base: paidWindow.key,
    carry: paidWindow.carry,
    grace: graceFrom,
    graceOnly,
    limit: graceOnly ? PLANS.free.responses : limits.responses,
    reset_at: graceEnd ? null : window.resetAt,
  };
}

const windowFilter = (alias: string) => `((${alias}.graceOnly=0 AND
  (p.month IN (${alias}.base,${alias}.carry) OR (length(p.month)=7 AND p.reserved_at>=${alias}.base)))
  OR p.reserved_at>=${alias}.grace)`;

type InstagramHealth = {
  status: 'connected' | 'disconnected' | 'error';
  updated_at: string | null;
};
type OverviewTenant = TenantRow & {
  active_people_count: number;
  addons_json: string | null;
  whatsapp_status: 'connected' | 'disconnected' | 'error' | null;
  whatsapp_token: string | null;
  whatsapp_health: 'unknown' | 'connected' | 'disconnected' | 'error' | null;
  whatsapp_health_updated_at: string | null;
  whatsapp_ai_enabled: number | null;
  instagram_status: InstagramHealth['status'] | null;
  instagram_updated_at: string | null;
  instagram_ai_enabled: number | null;
  has_catalog: number;
  still_empty: number;
  has_attendance: number;
  pending_attendance: number;
  pending_claims: number;
};

/** Progresso dos primeiros passos de um negócio, a partir dos dados que a Ativação já usa. */
function firstSteps(tenant: OverviewTenant, whatsappHealth?: string | null) {
  const config = {
    ...parseTenantConfig(tenant.business_profile, tenant.id),
    team_structure: teamStructureForPeople(tenant.active_people_count),
  };
  const whatsapp =
    tenant.whatsapp_status === 'connected' &&
    Boolean(tenant.whatsapp_token?.trim()) &&
    !['disconnected', 'error'].includes(whatsappHealth ?? 'unknown');
  return {
    settings: workspaceSettingsMissing(config, parseWorkspaceModules(tenant)).length === 0,
    catalog: Number(tenant.has_catalog) === 1,
    rule: Number(tenant.has_attendance) === 1,
    channel: whatsapp || tenant.instagram_status === 'connected',
    active: tenant.whatsapp_ai_enabled === 1 || tenant.instagram_ai_enabled === 1,
  };
}

export async function accountOverview(
  db: D1Database,
  userId: number,
  period: Period,
  now: number,
  portal?: RequestPortalContext,
): Promise<Overview> {
  const scope = managedScope('tenants', '?1', portal, 2);
  const [workspaces, metrics] = await Promise.all([
    db
      .prepare(`SELECT ${tenantOfferSelect}, ${activePeopleCountSql('tenants.id')} AS active_people_count, ${businessAddonsJsonSql('tenants.id')} AS addons_json, wa.status AS whatsapp_status,wa.access_token_enc AS whatsapp_token,
      wa.health_status AS whatsapp_health,wa.health_updated_at AS whatsapp_health_updated_at,
      wa.ai_enabled AS whatsapp_ai_enabled, ig.status AS instagram_status, ig.updated_at AS instagram_updated_at, ig.ai_enabled AS instagram_ai_enabled,
      EXISTS (SELECT 1 FROM catalog_items c WHERE c.tenant_id=tenants.id AND c.available=1 AND trim(c.name)<>'') AS has_catalog,
      (${emptyWorkspaceSql('tenants.id')}) AS still_empty,
      CASE tenants.vertical
        ${listVerticals()
          .map(
            (vertical) =>
              `WHEN '${vertical.id}' THEN (${vertical.attendance.configuredSql('tenants.id')})`,
          )
          .join('\n        ')}
        ELSE 0
      END AS has_attendance,
      ${pendingAttendanceCountSql('tenants.id', `?${scope.binds.length + 2}`)} AS pending_attendance,
      (SELECT count(*) FROM charges ch WHERE ch.tenant_id=tenants.id AND ch.status='informed') AS pending_claims
      ${tenantOfferFrom}
      LEFT JOIN channel_accounts wa ON wa.id=(
        SELECT a.id FROM channel_accounts a WHERE a.tenant_id=tenants.id AND a.channel='whatsapp'
        ORDER BY (a.status='connected') DESC,a.updated_at DESC,a.id DESC LIMIT 1)
      LEFT JOIN channel_accounts ig ON ig.id=(
        SELECT a.id FROM channel_accounts a WHERE a.tenant_id=tenants.id AND a.channel='instagram'
        ORDER BY (a.status='connected') DESC,a.updated_at DESC,a.id DESC LIMIT 1)
      WHERE ${scope.sql}
      ORDER BY tenants.name COLLATE NOCASE,tenants.id`)
      .bind(userId, ...scope.binds, agendaLocalMinute(now))
      .all<OverviewTenant>(),
    aggregateMetrics(db, userId, period, portal),
  ]);
  const owned =
    portal?.kind === 'team'
      ? undefined
      : workspaces.results.find((row) => row.owner_user_id === userId);
  const accountWindow = owned ? responseWindow(owned, now) : null;
  const usageWindows = workspaces.results.map((tenant) => responseWindow(tenant, now));
  const workspaceUsage = db
    .prepare(`WITH windows AS (
    SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.base') AS base,json_extract(value,'$.carry') AS carry,
      json_extract(value,'$.grace') AS grace,json_extract(value,'$.graceOnly') AS graceOnly FROM json_each(?1))
    SELECT w.id,coalesce(sum(p.amount),0) AS used FROM windows w
    LEFT JOIN plan_usage p ON p.tenant_id=w.id AND p.metric='responses' AND p.status<>'released' AND ${windowFilter('w')} GROUP BY w.id`)
    .bind(JSON.stringify(usageWindows));
  const accountUsage = db
    .prepare(`WITH w AS (SELECT ?2 AS base,?3 AS carry,?4 AS grace,?5 AS graceOnly)
    SELECT coalesce(sum(p.amount),0) AS used FROM plan_usage p CROSS JOIN w
    WHERE p.metric='responses' AND p.status<>'released' AND ${windowFilter('w')} AND (
      p.user_id=?1 OR (p.user_id IS NULL AND EXISTS(SELECT 1 FROM tenants WHERE id=p.tenant_id AND owner_user_id=?1)))`)
    .bind(
      userId,
      accountWindow?.base ?? null,
      accountWindow?.carry ?? null,
      accountWindow?.grace ?? null,
      Number(accountWindow?.graceOnly ?? false),
    );
  const [perWorkspaceUsage, accountUsed] = await Promise.all([
    workspaceUsage.all<{ id: string; used: number }>(),
    accountWindow ? accountUsage.first<number>('used') : null,
  ]);
  const usage = new Map(perWorkspaceUsage.results.map((row) => [row.id, row.used]));
  const totals = emptyMetrics();
  const rows = workspaces.results.map((tenant, index) => {
    const owns = tenant.owner_user_id === userId;
    const used = usage.get(tenant.id) ?? 0;
    const limit = tenant.monthly_responses_limit ?? null;
    // Sem conta do WhatsApp, o número nunca foi conectado; uma conta antiga mostra a última saúde.
    const health = tenant.whatsapp_health ?? ('unconfigured' as const);
    const rowMetrics = metrics.get(tenant.id) ?? emptyMetrics();
    for (const key of Object.keys(totals) as (keyof Metrics)[]) {
      if (key === 'orders_avg_prep_minutes') continue;
      totals[key] += rowMetrics[key];
    }
    return {
      slug: tenant.slug || tenant.id,
      name: tenant.name,
      preset_id: tenant.preset_id,
      vertical: tenant.vertical,
      addons: parseBusinessAddons(tenant.addons_json),
      owns,
      metrics: rowMetrics,
      agenda: parseWorkspaceModules(tenant).agenda,
      pending_attendance: parseWorkspaceModules(tenant).agenda
        ? Number(tenant.pending_attendance)
        : 0,
      pending_claims:
        parseWorkspaceModules(tenant).crm ||
        tenant.vertical === 'orders' ||
        tenant.vertical === 'store'
          ? Number(tenant.pending_claims)
          : 0,
      whatsapp: health,
      health_updated_at: tenant.whatsapp_health_updated_at,
      instagram: tenant.instagram_status ?? ('unconfigured' as const),
      instagram_updated_at: tenant.instagram_updated_at,
      ai_paused: tenant.whatsapp_ai_enabled !== 1 && tenant.instagram_ai_enabled !== 1,
      can_rebuild: owns && Number(tenant.still_empty) === 1,
      setup: firstSteps(tenant, health),
      quota: {
        limit,
        used,
        reset_at: (usageWindows[index] ?? responseWindow(tenant, now)).reset_at,
        state:
          limit === null
            ? ('ok' as const)
            : used >= limit
              ? ('exhausted' as const)
              : used >= limit * 0.8
                ? ('warning' as const)
                : ('ok' as const),
      },
    };
  });
  const used = Number(accountUsed ?? 0);
  const pool = accountWindow
    ? {
        used,
        limit: accountWindow.limit,
        reset_at: accountWindow.reset_at,
        available: accountWindow.limit === null ? null : Math.max(0, accountWindow.limit - used),
        allocated: rows.reduce((sum, row) => sum + (row.owns ? (row.quota.limit ?? 0) : 0), 0),
      }
    : null;
  const alerts = [
    ...rows.flatMap((row) =>
      (['whatsapp', 'instagram'] as const).flatMap((channel) => {
        const kind = row[channel];
        return kind === 'disconnected' || kind === 'error'
          ? [{ slug: row.slug, kind, channel }]
          : [];
      }),
    ),
    ...rows
      .filter((row) => row.quota.state === 'exhausted')
      .map((row) => ({ slug: row.slug, kind: 'exhausted' as const })),
    ...rows
      .filter((row) => row.quota.state === 'warning')
      .map((row) => ({ slug: row.slug, kind: 'warning' as const })),
  ];
  return { period, totals, pool, workspaces: rows, alerts };
}
