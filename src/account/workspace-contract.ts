import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';
import type { RuleSummary } from '../rules/contract';
import { PRESET_IDS, type PresetId } from '../shared/business-presets';
import type { NicheAnswers } from '../shared/niche-pack-contract';
import type { ReadinessIssue } from '../shared/readiness-contract';
import { GROWTH_ADDON_IDS, type GrowthAddonId, type VerticalId } from '../shared/vertical-contract';
import type {
  BusinessOffering,
  BusinessTeamStructure,
  Tenant,
  WorkspaceModules,
  WorkspaceSummary,
} from '../shared/types';

// Corpos e respostas de negócio / onboarding. Roda no painel e no Worker: não importe nada que
// dependa do Worker.

/**
 * Negócio a criar (ou a remontar enquanto vazio). Só a camada de composição monta isto, a partir
 * do nicho escolhido e das respostas às perguntas dele: o dono nunca escolhe o modelo.
 */
export interface WorkspaceCreateInput {
  name: string;
  preset_id: PresetId;
  niche_template: string | null;
  /** Ferramentas de crescimento iniciais; sem a lista, valem as padrão do tipo e do vocabulário. */
  addons?: GrowthAddonId[];
  /** Perfil que o dono já contou nas perguntas (nunca é perguntado de novo). */
  profile?: {
    business_description?: string;
    address?: string;
    hours?: string;
    service_location_details?: string;
    schedule_days?: ScheduleDayInput[];
    /** Respostas às perguntas do nicho, já limpas pelo pacote. */
    niche_answers?: NicheAnswers;
  };
  /** Chave de idempotência opcional (UUID gerado na criação curta). */
  creation_request_id?: string;
  /** Hash SHA-256 canônico do corpo inicial para detectar reutilização conflitante do requestId. */
  creation_request_hash?: string;
  /** Se falso, não cria pessoa titular automática (usado pela criação curta). */
  seed_owner_person?: boolean;
}

export interface ScheduleDayInput {
  day: number;
  enabled: boolean;
  startHour: string;
  startMinute: string;
  endHour: string;
  endMinute: string;
}

/** Corpo de PATCH /api/workspace/settings: nome, vocabulário e ferramentas de crescimento. */
export const workspaceSettingsBody = v.object({
  name: v.optional(v.string()),
  niche_template: v.nullish(v.string()),
  addons: v.optional(v.array(v.picklist(GROWTH_ADDON_IDS))),
});
export type WorkspaceSettingsInput = v.InferOutput<typeof workspaceSettingsBody>;

export type AttendanceBlocker =
  | 'business_info'
  | 'rule'
  | 'agenda_setup'
  | 'bookable_offer'
  | 'agenda'
  | 'catalog_items'
  | 'closer_professional'
  | 'offer_catalog'
  | 'whatsapp_connection'
  | 'instagram_connection';

export interface SecondaryVerticalReadiness {
  addon: VerticalId;
  label: string;
  ready: boolean;
  pending: string[];
  actionTab: string;
}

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
  connection?: {
    channelAccountId: number;
    connectionVersion: number;
    aiVersion: number;
    attendanceId: string | null;
    profileRevision: number | null;
    bindingRevision: number | null;
  };
  rule: RuleSummary | null;
  requires_catalog: boolean;
  can_simulate: boolean;
  requires_agenda: boolean;
  blockers: AttendanceBlocker[];
  issues?: ReadinessIssue[];
  readiness: WorkspaceReadiness;
}

export interface WorkspaceAccess {
  can_prepare: boolean;
  can_read_history: boolean;
  can_operate: boolean;
  readiness: WorkspaceReadiness;
  issues?: ReadinessIssue[];
  preset_id: PresetId;
  vertical: VerticalId;
  niche_template?: string | null;
  addons?: GrowthAddonId[];
  modules: WorkspaceModules;
  team_structure: BusinessTeamStructure | null;
  offerings: BusinessOffering[];
  settings_missing: string[];
  schedule_mode: Tenant['schedule_mode'] | null;
  setup: { has_offer: boolean; has_business_info: boolean };
  secondary_readiness?: SecondaryVerticalReadiness[];
  channels: {
    whatsapp: WorkspaceChannelAccess;
    instagram: WorkspaceChannelAccess;
  };
}

/** Crescer o negócio por um caminho definido (ex.: passar a vender produtos junto da Agenda). */
export const workspaceGrowBody = v.object({
  preset_id: v.picklist(PRESET_IDS),
});
/** Dados do negócio aberto que a página Configurações mostra. */
export interface WorkspaceDetails {
  id: string;
  slug?: string | null;
  name: string;
  preset_id?: PresetId | null;
  vertical: VerticalId;
  niche_template: string | null;
  addons: GrowthAddonId[];
  created_at?: string;
  modules: WorkspaceModules;
  is_owner: boolean;
  owner_name?: string;
  owner_email?: string;
  active_professionals_count: number;
}

export const workspaceRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/workspaces',
    response: responseOf<{
      workspaces: WorkspaceSummary[];
      userSlug?: string;
      /** Negócios ativos que o plano permite; `null` sem limite ou na equipe de outra conta. */
      workspaceLimit?: number | null;
    }>(),
  }),
  details: defineRoute({
    method: 'GET',
    path: '/api/workspace/settings',
    response: responseOf<{ workspace: WorkspaceDetails }>(),
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/workspace/settings',
    body: workspaceSettingsBody,
    response: responseOf<{ success: true }>(),
  }),
  grow: defineRoute({
    method: 'POST',
    path: '/api/workspace/grow',
    body: workspaceGrowBody,
    response: responseOf<{ success: true; preset_id: PresetId }>(),
  }),
};

/** Negócio guardado, sem atender, que pode voltar. */
export type ArchivedWorkspace = { slug: string; name: string };
