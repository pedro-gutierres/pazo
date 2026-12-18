import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';
import type { PresetId } from '../shared/business-presets';
import type {
  AccountTeamRecord,
  TeamInviteSummary,
  TeamMemberSummary,
  TeamRole,
  WorkspaceSummary,
} from '../shared/types';
import type { GrowthAddonId } from '../shared/vertical-contract';

// Corpos das rotas de Equipe. Roda no painel e no Worker: não importe nada que dependa do Worker.

const optionalText = v.optional(v.string());

export const teamPortalBody = v.object({
  name: optionalText,
  slug: optionalText,
  confirmSlugChange: v.optional(v.boolean()),
});
export type TeamPortalInput = v.InferOutput<typeof teamPortalBody>;

export const teamMemberBody = v.object({
  role: optionalText,
  all_workspaces: v.optional(v.boolean()),
  workspace_ids: v.optional(v.array(v.string())),
});
export type TeamMemberInput = v.InferOutput<typeof teamMemberBody>;

export const teamInviteBody = v.object({
  ...teamMemberBody.entries,
  name: optionalText,
  email: optionalText,
});
export type TeamInviteInput = v.InferOutput<typeof teamInviteBody>;

export const teamInviteAcceptBody = v.object({ password: optionalText, name: optionalText });
export type TeamInviteAcceptInput = v.InferOutput<typeof teamInviteAcceptBody>;

export function slugifyTeamName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export interface TeamWorkspaceOption
  extends Pick<WorkspaceSummary, 'id' | 'slug' | 'name' | 'created_at'> {
  preset_id?: PresetId;
  addons?: GrowthAddonId[];
}

export interface TeamInviteAuthorizedWorkspace {
  id: string;
  name: string;
  preset_id?: PresetId;
  capabilities: string[];
}

/**
 * Resume o que o convidado ou membro pode fazer em um negócio a partir do modelo,
 * ferramentas ligadas e papel. Sem expor roteiros internos nem credenciais.
 */
export function buildWorkspaceAccessSummary(
  workspace: { preset_id?: PresetId | null; addons?: readonly GrowthAddonId[] },
  role: TeamRole,
): string[] {
  const preset = workspace.preset_id;
  const addons = new Set<GrowthAddonId>(workspace.addons ?? []);
  const sees = role === 'viewer';
  const items: string[] = sees
    ? ['Ver os números do dia', 'Ver conversas']
    : ['Responder conversas'];
  if (preset === 'orders_menu' || preset === 'orders_retail') {
    items.push(sees ? 'Ver pedidos' : 'Atualizar pedidos');
  } else if (preset === 'quotes_services') {
    items.push(sees ? 'Ver orçamentos' : 'Responder orçamentos');
  } else if (
    preset === 'agenda_services' ||
    preset === 'agenda_services_products' ||
    preset === 'consultive_leads'
  ) {
    items.push(sees ? 'Ver horários' : 'Gerenciar horários');
  }
  if (preset === 'consultive_leads' || addons.has('crm')) {
    items.push(sees ? 'Ver funil' : 'Acompanhar funil');
  }
  if (role === 'admin') {
    items.push('Configurar ofertas, atendimento, conexões e equipe do negócio');
  }
  return items;
}

/** Para que a pessoa foi convidada, no e-mail e na página do convite. */
export function invitePurpose(role: TeamRole, names: string[], all: boolean): string {
  const target = all
    ? 'todos os negócios'
    : names.length > 2
      ? `${names.length} negócios`
      : names.join(' e ');
  return `${role === 'viewer' ? 'para acompanhar' : 'para cuidar de'} ${target}`;
}

export interface TeamDetailsResponse {
  team: AccountTeamRecord | null;
  portalUrl: string | null;
  baseDomain: string;
  members: TeamMemberSummary[];
  invites: Array<TeamInviteSummary & { expired?: boolean }>;
  workspaces: TeamWorkspaceOption[];
}

export interface TeamSlugAvailabilityResponse {
  available: boolean;
  slug: string;
  error?: string;
}

export interface TeamPortalResponse {
  success: true;
  team: AccountTeamRecord;
  portalUrl: string;
  created: boolean;
  slugChanged: boolean;
}

export interface TeamInviteSentResponse {
  success: true;
  invite: TeamInviteSummary & { expired?: boolean };
  inviteUrl: string;
  emailSent: boolean;
}

/** O que a página do convite mostra. Convite que não vale mais responde 404 com o motivo. */
export type TeamInviteInspection =
  | { valid: false; reason: 'not_found' | 'expired' | 'scope_empty' }
  | {
      valid: true;
      teamName: string;
      teamSlug: string;
      inviterName: string;
      hasExistingAccount: boolean;
      invite: {
        name: string;
        email: string;
        role: TeamRole;
        purpose: string;
        all_workspaces: boolean;
        workspaces: TeamInviteAuthorizedWorkspace[];
        expires_at: string;
      };
    };

export const teamRoutes = {
  details: defineRoute({
    method: 'GET',
    path: '/api/team',
    response: responseOf<TeamDetailsResponse>(),
  }),
  savePortal: defineRoute({
    method: 'PUT',
    path: '/api/team',
    body: teamPortalBody,
    response: responseOf<TeamPortalResponse>(),
  }),
  checkSlug: defineRoute({
    method: 'GET',
    path: '/api/team/slug-check',
    query: v.object({ slug: optionalText }),
    response: responseOf<TeamSlugAvailabilityResponse>(),
  }),
  createInvite: defineRoute({
    method: 'POST',
    path: '/api/team/invites',
    body: teamInviteBody,
    response: responseOf<TeamInviteSentResponse>(),
  }),
  resendInvite: defineRoute({
    method: 'POST',
    path: '/api/team/invites/:inviteId/resend',
    response: responseOf<TeamInviteSentResponse>(),
  }),
  cancelInvite: defineRoute({
    method: 'DELETE',
    path: '/api/team/invites/:inviteId',
    response: responseOf<{ success: true }>(),
  }),
  updateMember: defineRoute({
    method: 'PATCH',
    path: '/api/team/members/:memberId',
    body: teamMemberBody,
    response: responseOf<{ success: true }>(),
  }),
  revokeMember: defineRoute({
    method: 'DELETE',
    path: '/api/team/members/:memberId',
    response: responseOf<{ success: true }>(),
  }),
};

/** Convite aberto pela pessoa convidada, só no endereço da equipe. */
export const teamInviteRoutes = {
  inspect: defineRoute({
    method: 'GET',
    path: '/api/team/invite/:token',
    response: responseOf<TeamInviteInspection>(),
  }),
  accept: defineRoute({
    method: 'POST',
    path: '/api/team/invite/:token/accept',
    body: teamInviteAcceptBody,
    response: responseOf<{ success: true; redirect: string }>(),
  }),
};
