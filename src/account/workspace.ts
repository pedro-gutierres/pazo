import { AppError } from '../shared/errors';
import type { Tenant, WorkspaceSummary } from '../shared/types';
import { generateWorkspaceSlug } from '../shared/slug';
import { getUserById } from './users-repo';
import { accountOffer } from '../billing';
import {
  getBusinessPreset,
  presetAllowsNiche,
  presetVerticals,
  type CreatablePresetId,
} from '../shared/business-presets';
import {
  getClientVertical,
  resolveNicheTemplate,
  type GrowthAddonId,
  type VerticalId,
} from '../shared/vertical-contract';
import { parseBusinessAddons, parseWorkspaceModules } from './workspace-modules';
import { teamStructureForPeople } from './business-profile-contract';
import type { WorkspaceCreateInput, WorkspaceSettingsInput } from './workspace-contract';
import type { RequestPortalContext } from './portal-host';
import { hasAccountTeamMembersOrInvites } from './team-access-repo';
import {
  findFirstOwnedWorkspace,
  insertWorkspaceWithinPlanLimit,
  listOwnedWorkspaceRows,
  listTeamMemberWorkspaceRows,
  updateWorkspaceMetadataAndAddons,
  type WorkspaceRow,
} from './workspaces-repo';

class WorkspaceLimitError extends AppError {
  constructor(plan: string, limit: number) {
    super(
      403,
      'WORKSPACE_LIMIT_REACHED',
      `O plano ${plan} permite até ${limit} ${limit === 1 ? 'negócio ativo' : 'negócios ativos'}.`,
    );
  }
}

function workspaceName(raw: string | undefined): string | undefined {
  const name = raw?.trim();
  if (name !== undefined && (name.length < 2 || name.length > 120))
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  return name;
}

function nicheForPreset(presetId: CreatablePresetId, niche: string | null | undefined) {
  const value = niche ?? null;
  if (!presetAllowsNiche(presetId, value))
    throw new Error('Esse tipo de negócio não combina com o que foi montado.');
  return value;
}

function mapWorkspaceRow(r: WorkspaceRow, userId: number): WorkspaceSummary {
  const isOwner = r.owner_user_id === userId || r.role === 'owner';
  const addons = parseBusinessAddons(r.addons_json);
  return {
    id: r.id,
    slug: r.slug || r.id,
    name: r.name,
    preset_id: r.preset_id,
    vertical: r.vertical,
    niche_template: r.niche_template,
    addons,
    is_owner: isOwner,
    role: r.owner_user_id === userId ? 'owner' : r.role,
    team_structure: teamStructureForPeople(r.active_people_count) ?? null,
    modules: parseWorkspaceModules({
      preset_id: r.preset_id,
      vertical: r.vertical,
      niche_template: r.niche_template,
      addons,
    }),
    owner_name: r.owner_name ?? undefined,
    owner_email: r.owner_email ?? undefined,
    wa_configured: Boolean(r.phone_number_id),
    display_phone: r.display_phone || null,
    created_at: r.created_at,
  };
}

export async function hasActiveTeamDirectory(
  db: D1Database,
  ownerUserId: number,
): Promise<boolean> {
  return hasAccountTeamMembersOrInvites(db, ownerUserId);
}

export async function listUserWorkspaces(
  db: D1Database,
  userId: number,
  portal?: RequestPortalContext,
): Promise<WorkspaceSummary[]> {
  if (portal?.kind === 'unknown_subdomain') return [];

  if (portal?.kind === 'team') {
    if (portal.team.owner_user_id === userId) {
      const results = await listOwnedWorkspaceRows(db, userId);
      return results.map((r) => mapWorkspaceRow(r, userId));
    }

    const results = await listTeamMemberWorkspaceRows(
      db,
      userId,
      portal.team.id,
      portal.team.owner_user_id,
    );
    return results.map((r) => mapWorkspaceRow(r, userId));
  }

  const results = await listOwnedWorkspaceRows(db, userId);
  return results.map((r) => mapWorkspaceRow(r, userId));
}

export async function createWorkspace(
  db: D1Database,
  userId: number,
  body: WorkspaceCreateInput,
  buildExtraStatements?: (params: {
    tenantId: string;
    verticals: readonly VerticalId[];
  }) => readonly D1PreparedStatement[],
) {
  const name = workspaceName(body.name);
  if (!name) throw new Error('Informe o nome do negócio.');
  const presetId = body.preset_id;
  const nicheTemplate = nicheForPreset(presetId, body.niche_template);
  const user = await getUserById(db, userId);
  if (user?.active !== 1) throw new Error('Usuário inativo ou não encontrado.');

  const recipe = getBusinessPreset(presetId);
  const niche = resolveNicheTemplate(recipe.vertical, nicheTemplate);
  const addons: GrowthAddonId[] = [
    ...new Set(
      body.addons ?? [
        ...getClientVertical(recipe.vertical).defaultAddons,
        ...(niche?.defaultAddons ?? []),
      ],
    ),
  ];
  const config = { business_name: name };
  const slug = generateWorkspaceSlug();
  const id = `ws-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const created = await insertWorkspaceWithinPlanLimit(db, {
    id,
    slug,
    name,
    botConfigJson: JSON.stringify(config),
    presetId,
    nicheTemplate,
    addons,
    createdAt: now,
    ownerUserId: userId,
    extraStatements: buildExtraStatements?.({ tenantId: id, verticals: presetVerticals(presetId) }),
  });

  if (!created) {
    const offer = await accountOffer(db, userId);
    if (offer?.workspaces != null) throw new WorkspaceLimitError(offer.name, offer.workspaces);
    throw new Error('A conta ou a oferta mudou. Tente novamente.');
  }

  return {
    success: true,
    workspace: {
      id,
      slug,
      name,
      preset_id: presetId,
      vertical: recipe.vertical,
      niche_template: nicheTemplate,
      addons,
      is_owner: true,
      role: 'owner' as const,
      modules: parseWorkspaceModules({
        preset_id: presetId,
        niche_template: nicheTemplate,
        addons,
      }),
      owner_name: user.name,
      owner_email: user.email,
      wa_configured: false,
      display_phone: null,
      created_at: now,
    },
  };
}

export async function getWorkspaceDetails(db: D1Database, tenant: Tenant, isOwner: boolean) {
  const owner = tenant.owner_user_id ? await getUserById(db, tenant.owner_user_id) : null;
  return {
    workspace: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      preset_id: tenant.preset_id,
      vertical: tenant.vertical ?? 'agenda',
      niche_template: tenant.niche_template ?? null,
      addons: tenant.addons ?? [],
      created_at: tenant.created_at,
      modules: parseWorkspaceModules(tenant),
      is_owner: isOwner,
      owner_name: owner?.name,
      owner_email: owner?.email,
      active_professionals_count: tenant.active_people_count,
    },
  };
}

export async function updateWorkspace(
  db: D1Database,
  tenant: Tenant,
  body: WorkspaceSettingsInput,
) {
  const name = workspaceName(body.name);
  const updateNicheTemplate = body.niche_template !== undefined;
  const nicheTemplate = updateNicheTemplate
    ? tenant.preset_id
      ? nicheForPreset(tenant.preset_id, body.niche_template)
      : (body.niche_template ?? null)
    : null;
  const currentAddons = new Set<GrowthAddonId>(tenant.addons ?? []);
  const target = body.addons ? new Set<GrowthAddonId>(body.addons) : currentAddons;
  const updated = await updateWorkspaceMetadataAndAddons(db, {
    tenantId: tenant.id,
    name: name ?? null,
    nicheTemplate,
    updateNicheTemplate,
    addonsToEnable: [...target].filter((addon) => !currentAddons.has(addon)),
    addonsToDisable: [...currentAddons].filter((addon) => !target.has(addon)),
  });
  if (!updated) throw new Error('Negócio inativo ou não encontrado.');
  return { success: true };
}

/** Primeiro espaço de trabalho ativo do titular, o mais antigo. */
export function firstOwnedWorkspace(db: D1Database, userId: number) {
  return findFirstOwnedWorkspace(db, userId);
}
