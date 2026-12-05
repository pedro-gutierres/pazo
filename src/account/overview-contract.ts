import * as v from 'valibot';

/** Teto mensal de respostas de um negócio na Visão geral; `null` remove o teto. */
export const workspaceQuotaBody = v.object({
  monthly_responses_limit: v.nullable(v.number()),
});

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
  metrics: OverviewMetrics;
  agenda: boolean;
  pending_attendance: number;
  pending_claims: number;
  whatsapp: 'unknown' | 'connected' | 'disconnected' | 'error' | 'unconfigured' | undefined;
  health_updated_at: string | null | undefined;
  instagram: 'connected' | 'disconnected' | 'error' | 'unconfigured';
  instagram_updated_at: string | null;
  ai_paused: boolean;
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
  | { slug: string; kind: 'disconnected' | 'error'; channel: 'whatsapp' | 'instagram' }
  | { slug: string; kind: 'exhausted' | 'warning' };

export type Overview = {
  period: OverviewPeriod;
  totals: OverviewMetrics;
  pool: OverviewPool | null;
  workspaces: OverviewWorkspace[];
  alerts: OverviewAlert[];
};

export type WorkspaceQuotaResponse = {
  monthly_responses_limit: number | null;
};
