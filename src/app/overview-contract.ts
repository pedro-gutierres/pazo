import type { CreatablePresetId } from '../shared/business-presets';
import type { GrowthAddonId, VerticalId } from '../shared/vertical-contract';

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
};

export type OverviewSetupSteps = {
  settings: boolean;
  catalog: boolean;
  rule: boolean;
  channel: boolean;
  active: boolean;
};

export type OverviewWorkspaceQuota = {
  limit: number | null;
  used: number;
  reset_at: string | null;
  state: 'ok' | 'warning' | 'exhausted';
};

export type OverviewWorkspace = {
  slug: string;
  name: string;
  owns: boolean;
  preset_id?: CreatablePresetId;
  vertical?: VerticalId;
  addons?: GrowthAddonId[];
  metrics: OverviewMetrics;
  agenda: boolean;
  pending_attendance: number;
  pending_claims: number;
  whatsapp: 'unknown' | 'connected' | 'disconnected' | 'error' | 'unconfigured' | undefined;
  health_updated_at: string | null | undefined;
  instagram: 'connected' | 'disconnected' | 'error' | 'unconfigured';
  instagram_updated_at: string | null;
  ai_paused: boolean;
  /** Titular de um negócio ainda vazio: pode contar de novo e remontar o negócio. */
  can_rebuild: boolean;
  setup: OverviewSetupSteps;
  quota: OverviewWorkspaceQuota;
};

export type OverviewPool = {
  used: number;
  limit: number | null;
  reset_at: string | null;
  available: number | null;
  allocated: number;
};

export type OverviewAlert =
  | {
      slug: string;
      kind: 'disconnected' | 'error';
      channel: 'whatsapp' | 'instagram';
    }
  | { slug: string; kind: 'exhausted' | 'warning' };

export type Overview = {
  period: OverviewPeriod;
  totals: OverviewMetrics;
  pool: OverviewPool | null;
  workspaces: OverviewWorkspace[];
  alerts: OverviewAlert[];
};
