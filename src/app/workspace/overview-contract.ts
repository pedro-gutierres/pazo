import type { PresetId } from '../../shared/business-presets';
import type { GrowthAddonId, VerticalId } from '../../shared/vertical-contract';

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

export type OverviewStatusFilter = 'all' | 'attention' | 'setup' | 'live' | 'paused';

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
  public_name?: string | null;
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
};
