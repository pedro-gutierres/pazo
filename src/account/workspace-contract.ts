import * as v from 'valibot';
import type { RuleSummary } from '../rules/contract';
import type {
  BusinessOffering,
  BusinessTeamStructure,
  Tenant,
  WorkspaceModules,
} from '../shared/types';

// Corpos e respostas de negócio / onboarding. Roda no painel e no Worker: não importe nada que
// dependa do Worker.

const moduleToggle = v.optional(v.boolean());

/** Corpo de POST /api/workspaces e PATCH /api/workspace/settings. */
export const workspaceBody = v.object({
  name: v.optional(v.string()),
  modules: v.optional(
    v.strictObject({
      agenda: moduleToggle,
      crm: moduleToggle,
      followup: moduleToggle,
      tracking: moduleToggle,
      health: moduleToggle,
    } satisfies Record<keyof WorkspaceModules, v.GenericSchema>),
  ),
});
export type WorkspaceInput = v.InferOutput<typeof workspaceBody>;

export type AttendanceBlocker =
  | 'business_info'
  | 'rule'
  | 'agenda_setup'
  | 'bookable_offer'
  | 'agenda'
  | 'catalog_items'
  | 'closer_professional'
  | 'whatsapp_connection'
  | 'instagram_connection';

export interface WorkspaceReadiness {
  training: boolean;
  whatsapp: boolean;
  agenda: boolean;
}

export interface WorkspaceChannelAccess {
  ready: boolean;
  enabled: boolean;
  can_operate: boolean;
  connected: boolean;
  account_label: string | null;
  rule: RuleSummary | null;
  requires_catalog: boolean;
  can_simulate: boolean;
  requires_agenda: boolean;
  blockers: AttendanceBlocker[];
  readiness: WorkspaceReadiness;
}

export interface WorkspaceAccess {
  can_prepare: boolean;
  can_read_history: boolean;
  can_operate: boolean;
  readiness: WorkspaceReadiness;
  modules: WorkspaceModules;
  team_structure: BusinessTeamStructure | null;
  offerings: BusinessOffering[];
  settings_missing: string[];
  schedule_mode: Tenant['schedule_mode'] | null;
  setup: { has_offer: boolean; has_business_info: boolean };
  channels: {
    whatsapp: WorkspaceChannelAccess;
    instagram: WorkspaceChannelAccess;
  };
}

/** Teto mensal de respostas de um negócio na Visão geral; `null` remove o teto. */
export const workspaceQuotaBody = v.object({
  monthly_responses_limit: v.nullable(v.number()),
});

export type WorkspaceQuotaResponse = {
  monthly_responses_limit: number | null;
};
