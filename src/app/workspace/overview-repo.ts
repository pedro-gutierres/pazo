import { pendingAttendanceCountSql } from '../../agenda';
import { agendaLocalMinute } from '../../agenda';
import { graveCasesSql } from '../../attendance';
import { PLANS, quotaContext, tenantOfferSelect, tenantOfferFrom } from '../../billing';
import {
  businessAddonsJsonSql,
  parseBusinessAddons,
  parseWorkspaceModules,
  teamMemberHasWorkspaceSql,
  type RequestPortalContext,
} from '../../account';
import { normalizeSearchText } from '../../shared/dashboard-navigation';
import type { TenantRow } from '../../shared/types';
import type {
  Overview,
  OverviewMetrics,
  OverviewPeriod,
  OverviewStatusFilter,
  OverviewWorkspace,
  OverviewWorkspaceStatusGroup,
} from './overview-contract';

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
  quotes_waiting: 0,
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

export function aggregateMetrics(
  db: D1Database,
  userId: number,
  period: Period,
  portal?: RequestPortalContext,
) {
  const scope = managedScope('t', '?1', portal, 4);
  return metricsFor(db, scope.sql, [userId, period.start, period.end, ...scope.binds]);
}

/** Números de um negócio só no período (o Início usa os de hoje). */
export async function workspaceMetrics(
  db: D1Database,
  tenantId: string,
  period: Period,
): Promise<Metrics> {
  const metrics = await metricsFor(db, 't.id=?1', [tenantId, period.start, period.end]);
  return metrics.get(tenantId) ?? emptyMetrics();
}

/** `?1` fica para o escopo; `?2` e `?3` são o começo e o fim do período. */
async function metricsFor(db: D1Database, scopeSql: string, binds: unknown[]) {
  const { results } = await db
    .prepare(`WITH scope AS MATERIALIZED (SELECT t.id FROM tenants t WHERE ${scopeSql}),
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
        sum(CASE WHEN o.status NOT IN ('canceled','awaiting_payment') AND o.created_at>=datetime(?2) AND o.created_at<datetime(?3) THEN 1 ELSE 0 END) AS orders,
        sum(CASE WHEN o.status IN ('new','preparing') THEN 1 ELSE 0 END) AS orders_preparing,
        sum(CASE WHEN o.status NOT IN ('canceled','awaiting_payment') AND o.created_at>=datetime(?2) AND o.created_at<datetime(?3) THEN o.total_cents ELSE 0 END) AS orders_revenue_cents,
        coalesce(round(avg(CASE WHEN o.completed_at IS NOT NULL AND o.created_at>=datetime(?2) AND o.created_at<datetime(?3)
          THEN (unixepoch(o.completed_at)-unixepoch(o.created_at))/60.0 END)),0) AS orders_avg_prep_minutes
      FROM orders o JOIN scope s ON s.id=o.tenant_id GROUP BY o.tenant_id
    ), quote_stats AS (
      SELECT q.tenant_id,count(*) AS waiting FROM quotes q JOIN scope s ON s.id=q.tenant_id
      WHERE q.status='waiting' GROUP BY q.tenant_id
    )
    SELECT s.id,coalesce(l.leads,0) AS leads,coalesce(l.paid,0) AS paid,coalesce(l.organic,0) AS organic,
      coalesce(l.rule,0) AS rule,coalesce(l.unattributed,0) AS unattributed,coalesce(l.converted_leads,0) AS converted_leads,
      coalesce(b.total,0) AS appointments,coalesce(c.total,0) AS confirmed,
      coalesce(v.total,0) AS sales,coalesce(v.cents,0) AS revenue_cents,coalesce(r.total,0) AS responses,
      coalesce(os.orders,0) AS orders,coalesce(os.orders_preparing,0) AS orders_preparing,
      coalesce(os.orders_revenue_cents,0) AS orders_revenue_cents,coalesce(os.orders_avg_prep_minutes,0) AS orders_avg_prep_minutes,
      coalesce(qs.waiting,0) AS quotes_waiting
    FROM scope s LEFT JOIN leads l ON l.tenant_id=s.id LEFT JOIN bookings b ON b.tenant_id=s.id
    LEFT JOIN confirmations c ON c.tenant_id=s.id LEFT JOIN sales v ON v.tenant_id=s.id LEFT JOIN responses r ON r.tenant_id=s.id
    LEFT JOIN order_stats os ON os.tenant_id=s.id LEFT JOIN quote_stats qs ON qs.tenant_id=s.id`)
    .bind(...binds)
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
  public_name: string | null;
  addons_json: string | null;
  whatsapp_health: 'unknown' | 'connected' | 'disconnected' | 'error' | null;
  whatsapp_health_updated_at: string | null;
  active_ai: number;
  instagram_status: InstagramHealth['status'] | null;
  instagram_updated_at: string | null;
  conn_total: number;
  conn_connected: number;
  conn_ai_enabled: number;
  conn_attention: number;
  conn_wa_connected: number;
  conn_ig_connected: number;
  pending_attendance: number;
  pending_claims: number;
  urgent_count: number;
};

export type OverviewQueryOptions = {
  q?: string;
  status?: OverviewStatusFilter;
  page?: number;
  pageSize?: number;
};

function hasBrokenChannel(row: Pick<OverviewWorkspace, 'whatsapp' | 'instagram'>) {
  return (
    row.whatsapp === 'error' ||
    row.whatsapp === 'disconnected' ||
    row.instagram === 'error' ||
    row.instagram === 'disconnected'
  );
}

function hasConfiguredChannel(row: Pick<OverviewWorkspace, 'whatsapp' | 'instagram'>) {
  return (
    (row.whatsapp !== undefined && row.whatsapp !== 'unconfigured') ||
    row.instagram !== 'unconfigured'
  );
}

function workspaceStatusGroup(row: OverviewWorkspace): OverviewWorkspaceStatusGroup {
  if (
    (row.urgent_count ?? 0) > 0 ||
    hasBrokenChannel(row) ||
    row.pending_attendance > 0 ||
    row.pending_claims > 0 ||
    row.quota.state !== 'ok'
  ) {
    return 'attention';
  }
  if (row.ai_active) return 'live';
  if (hasConfiguredChannel(row)) return 'paused';
  return 'setup';
}

function workspaceSortPriority(row: OverviewWorkspace): number {
  if ((row.urgent_count ?? 0) > 0 || hasBrokenChannel(row)) return 0;
  if (row.pending_attendance > 0 || row.pending_claims > 0 || row.quota.state !== 'ok') return 1;
  if (!row.ai_active && !hasConfiguredChannel(row)) return 2;
  return 3;
}

function matchesStatusFilter(row: OverviewWorkspace, status: OverviewStatusFilter): boolean {
  if (status === 'all') return true;
  if (status === 'attention') {
    return (
      (row.urgent_count ?? 0) > 0 ||
      hasBrokenChannel(row) ||
      row.pending_attendance > 0 ||
      row.pending_claims > 0 ||
      row.quota.state !== 'ok'
    );
  }
  if (status === 'live') return row.ai_active;
  if (status === 'paused') {
    return !row.ai_active && hasConfiguredChannel(row) && !hasBrokenChannel(row);
  }
  if (status === 'setup') return !row.ai_active && !hasConfiguredChannel(row);
  return true;
}

export async function accountOverview(
  db: D1Database,
  userId: number,
  period: Period,
  now: number,
  portal?: RequestPortalContext,
  options?: OverviewQueryOptions,
): Promise<Overview> {
  const scope = managedScope('tenants', '?1', portal, 2);
  const [workspaces, metrics] = await Promise.all([
    db
      .prepare(`SELECT ${tenantOfferSelect}, json_extract(tenants.business_profile, '$.business_name') AS public_name,
      ${businessAddonsJsonSql('tenants.id')} AS addons_json,
      coalesce(wa_err.health_status, wa.health_status) AS whatsapp_health,
      coalesce(wa_err.health_updated_at, wa.health_updated_at) AS whatsapp_health_updated_at,
      coalesce(ig_err.status, ig.status) AS instagram_status,
      coalesce(ig_err.updated_at, ig.updated_at) AS instagram_updated_at,
      coalesce(cs.conn_total, 0) AS conn_total,
      coalesce(cs.conn_connected, 0) AS conn_connected,
      coalesce(cs.conn_ai_enabled, 0) AS conn_ai_enabled,
      coalesce(cs.conn_attention, 0) AS conn_attention,
      coalesce(cs.conn_wa_connected, 0) AS conn_wa_connected,
      coalesce(cs.conn_ig_connected, 0) AS conn_ig_connected,
      (coalesce(cs.conn_ai_enabled, 0) > 0) AS active_ai,
      ${pendingAttendanceCountSql('tenants.id', `?${scope.binds.length + 2}`)} AS pending_attendance,
      (SELECT count(*) FROM charges ch WHERE ch.tenant_id=tenants.id AND ch.status='informed') AS pending_claims,
      ${graveCasesSql('tenants.id')} AS urgent_count
      ${tenantOfferFrom}
      LEFT JOIN (
        SELECT tenant_id,
          count(*) AS conn_total,
          sum(status='connected') AS conn_connected,
          sum(status='connected' AND ai_enabled=1) AS conn_ai_enabled,
          sum(status='error' OR (status='connected' AND health_status IN ('disconnected','error'))) AS conn_attention,
          sum(channel='whatsapp' AND status='connected') AS conn_wa_connected,
          sum(channel='instagram' AND status='connected') AS conn_ig_connected
        FROM channel_accounts WHERE channel IN ('whatsapp','instagram') GROUP BY tenant_id
      ) cs ON cs.tenant_id=tenants.id
      LEFT JOIN channel_accounts wa_err ON wa_err.id=(
        SELECT a.id FROM channel_accounts a WHERE a.tenant_id=tenants.id AND a.channel='whatsapp'
          AND (a.status='error' OR (a.status='connected' AND a.health_status IN ('disconnected','error')))
        ORDER BY a.updated_at DESC,a.id DESC LIMIT 1)
      LEFT JOIN channel_accounts wa ON wa.id=(
        SELECT a.id FROM channel_accounts a WHERE a.tenant_id=tenants.id AND a.channel='whatsapp'
        ORDER BY (a.status='connected') DESC,a.updated_at DESC,a.id DESC LIMIT 1)
      LEFT JOIN channel_accounts ig_err ON ig_err.id=(
        SELECT a.id FROM channel_accounts a WHERE a.tenant_id=tenants.id AND a.channel='instagram'
          AND a.status='error'
        ORDER BY a.updated_at DESC,a.id DESC LIMIT 1)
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
  const allRows: OverviewWorkspace[] = workspaces.results.map((tenant, index) => {
    const owns = tenant.owner_user_id === userId;
    const used = usage.get(tenant.id) ?? 0;
    const limit = tenant.monthly_responses_limit ?? null;
    // Sem conta do WhatsApp, o número nunca foi conectado; uma conta antiga mostra a última saúde.
    const health = tenant.whatsapp_health ?? ('unconfigured' as const);
    const rowMetrics = metrics.get(tenant.id) ?? emptyMetrics();
    const publicName =
      typeof tenant.public_name === 'string' && tenant.public_name.trim()
        ? tenant.public_name.trim()
        : null;
    const baseRow: OverviewWorkspace = {
      slug: tenant.slug || tenant.id,
      name: tenant.name,
      public_name: publicName,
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
        tenant.vertical === 'quotes' ||
        tenant.vertical === 'store'
          ? Number(tenant.pending_claims)
          : 0,
      urgent_count: Number(tenant.urgent_count ?? 0),
      whatsapp: health,
      health_updated_at: tenant.whatsapp_health_updated_at,
      instagram: tenant.instagram_status ?? ('unconfigured' as const),
      instagram_updated_at: tenant.instagram_updated_at,
      ai_active: tenant.active_ai === 1,
      connections: {
        total: Number(tenant.conn_total ?? 0),
        connected: Number(tenant.conn_connected ?? 0),
        ai_enabled: Number(tenant.conn_ai_enabled ?? 0),
        attention: Number(tenant.conn_attention ?? 0),
        whatsapp_connected: Number(tenant.conn_wa_connected ?? 0),
        instagram_connected: Number(tenant.conn_ig_connected ?? 0),
      },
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
    return { ...baseRow, status_group: workspaceStatusGroup(baseRow) };
  });

  const queryText = normalizeSearchText(options?.q ?? '');
  const statusFilter: OverviewStatusFilter = options?.status ?? 'all';
  const filtered = allRows
    .filter((row) => matchesStatusFilter(row, statusFilter))
    .filter((row) => {
      if (!queryText) return true;
      const haystacks = [row.name, row.public_name ?? '', row.slug].map(normalizeSearchText);
      return haystacks.some((text) => text.includes(queryText));
    })
    .sort((a, b) => {
      const prio = workspaceSortPriority(a) - workspaceSortPriority(b);
      if (prio !== 0) return prio;
      const nameCmp = normalizeSearchText(a.name).localeCompare(normalizeSearchText(b.name));
      if (nameCmp !== 0) return nameCmp;
      return a.slug.localeCompare(b.slug);
    });

  const pageSize = Math.min(Math.max(options?.pageSize ?? 100, 1), 100);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(options?.page ?? 1, 1), totalPages);
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const used = Number(accountUsed ?? 0);
  const pool = accountWindow
    ? {
        used,
        limit: accountWindow.limit,
        reset_at: accountWindow.reset_at,
        available: accountWindow.limit === null ? null : Math.max(0, accountWindow.limit - used),
        allocated: allRows.reduce((sum, row) => sum + (row.owns ? (row.quota.limit ?? 0) : 0), 0),
      }
    : null;
  const isMainPortal = portal?.kind !== 'team';
  const ownedCount = allRows.filter((row) => row.owns).length;
  const workspaceLimit =
    isMainPortal && owned ? quotaContext(owned, now).limits.workspaces : undefined;
  return {
    pool,
    workspaces: paged,
    total: allRows.length,
    filtered_total: filtered.length,
    page,
    page_size: pageSize,
    ...(isMainPortal
      ? {
          workspace_limit: workspaceLimit ?? null,
          can_create_workspace:
            workspaceLimit === undefined || workspaceLimit === null || ownedCount < workspaceLimit,
          can_manage_billing: ownedCount > 0,
        }
      : {
          can_create_workspace: false,
          can_manage_billing: false,
        }),
  };
}
