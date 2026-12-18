import * as v from 'valibot';
import { defineRoute, positiveIntegerQuery, responseOf } from '../../shared/api-contract';
import type { ArchivedWorkspace } from '../../account/workspace-contract';
import type { PresetId } from '../../shared/business-presets';
import type { GrowthAddonId, VerticalId } from '../../shared/vertical-contract';

export const OVERVIEW_PERIODS = ['today', '7d', '30d', 'this_month', 'last_month'] as const;
export type OverviewPeriodId = (typeof OVERVIEW_PERIODS)[number];

export type OverviewPeriod = { start: string; end: string };

export type OverviewMetrics = {
  leads: number;
  paid: number;
  organic: number;
  rule: number;
  unattributed: number;
  appointments: number;
  confirmed: number;
  sales: number;
  revenue_cents: number;
  converted_leads: number;
  responses: number;
  orders: number;
  orders_preparing: number;
  orders_revenue_cents: number;
  orders_avg_prep_minutes: number;
  quotes_waiting: number;
};

export type OverviewWorkspaceQuota = {
  limit: number | null;
  used: number;
  reset_at: string | null;
  state: 'ok' | 'warning' | 'exhausted';
};

export const OVERVIEW_STATUS_FILTERS = ['all', 'attention', 'setup', 'live', 'paused'] as const;
export type OverviewStatusFilter = (typeof OVERVIEW_STATUS_FILTERS)[number];

export type OverviewWorkspaceStatusGroup = 'attention' | 'setup' | 'live' | 'paused';

export type OverviewConnectionsSummary = {
  total: number;
  connected: number;
  ai_enabled: number;
  attention: number;
  whatsapp_connected: number;
  instagram_connected: number;
};

export type OverviewWorkspace = {
  slug: string;
  name: string;
  niche_template?: string | null;
  owns: boolean;
  preset_id?: PresetId;
  vertical?: VerticalId;
  addons?: GrowthAddonId[];
  metrics: OverviewMetrics;
  agenda: boolean;
  pending_attendance: number;
  pending_claims: number;
  urgent_count?: number;
  whatsapp: 'unknown' | 'connected' | 'disconnected' | 'error' | 'unconfigured' | undefined;
  health_updated_at: string | null | undefined;
  instagram: 'connected' | 'disconnected' | 'error' | 'unconfigured';
  instagram_updated_at: string | null;
  /** A IA está ligada em pelo menos um canal. O caminho até lá fica no Início do negócio. */
  ai_active: boolean;
  connections?: OverviewConnectionsSummary;
  status_group?: OverviewWorkspaceStatusGroup;
  quota: OverviewWorkspaceQuota;
};

export type OverviewPool = {
  used: number;
  limit: number | null;
  reset_at: string | null;
  available: number | null;
  allocated: number;
};

/** Meus negócios: os negócios da conta com as métricas do período pedido e a cota. */
export type Overview = {
  pool: OverviewPool | null;
  workspaces: OverviewWorkspace[];
  total?: number;
  filtered_total?: number;
  page?: number;
  page_size?: number;
  workspace_limit?: number | null;
  can_create_workspace?: boolean;
  can_manage_billing?: boolean;
  /** Negócios guardados, que podem voltar. Só para quem é dono, fora do endereço da equipe. */
  archived?: ArchivedWorkspace[];
  /** Equipes de outras contas em que a pessoa trabalha; cada uma abre no próprio endereço. */
  other_accounts?: OverviewOtherAccount[];
};

export type OverviewOtherAccount = { name: string; url: string; workspaces: string[] };

export const overviewRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/overview',
    query: v.object({
      period: v.optional(v.picklist(OVERVIEW_PERIODS), '30d'),
      status: v.optional(v.picklist(OVERVIEW_STATUS_FILTERS), 'all'),
      q: v.optional(v.string()),
      page: v.optional(positiveIntegerQuery),
      page_size: v.optional(positiveIntegerQuery),
    }),
    response: responseOf<Overview>(),
  }),
  /** Teto mensal de respostas de um negócio; `null` remove o teto. */
  updateQuota: defineRoute({
    method: 'PATCH',
    path: '/api/overview/workspaces/:slug/quota',
    body: v.object({ monthly_responses_limit: v.nullable(v.number()) }),
    response: responseOf<{ monthly_responses_limit: number | null }>(),
  }),
  archive: defineRoute({
    method: 'POST',
    path: '/api/overview/workspaces/:slug/archive',
    response: responseOf<{ success: true }>(),
  }),
  restore: defineRoute({
    method: 'POST',
    path: '/api/overview/workspaces/:slug/restore',
    response: responseOf<{ success: true }>(),
  }),
  /** Exclui de vez um negócio arquivado; `name` é o nome digitado para confirmar. */
  remove: defineRoute({
    method: 'POST',
    path: '/api/overview/workspaces/:slug/delete',
    body: v.object({ name: v.pipe(v.string(), v.maxLength(200)) }),
    response: responseOf<{ success: true }>(),
  }),
};
