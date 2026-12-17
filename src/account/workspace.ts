import { AppError } from '../shared/errors';
import type { Tenant, WorkspaceSummary } from '../shared/types';
import { generateWorkspaceSlug } from '../shared/slug';
import { cleanNicheAnswers, resolveNichePack, type NicheAnswers } from '../shared/niche-packs';
import { getUserById } from './users-repo';
import { accountOffer } from '../billing';
import {
  canGrowPreset,
  getBusinessPreset,
  presetAllowsNiche,
  presetVerticals,
  type PresetId,
} from '../shared/business-presets';
import {
  getClientVertical,
  resolveNicheTemplate,
  type GrowthAddonId,
  type VerticalId,
} from '../shared/vertical-contract';
import { parseBusinessAddons, parseWorkspaceModules } from './workspace-modules';
import { teamStructureForPeople } from './business-profile-contract';
import type {
  WorkspaceCreateInput,
  WorkspaceDetails,
  WorkspaceSettingsInput,
} from './workspace-contract';
import type { RequestPortalContext } from './portal-host';
import {
  archiveObstacles,
  archiveWorkspaceRow,
  findFirstOwnedWorkspace,
  findWorkspaceByCreationRequest,
  growWorkspaceRow,
  insertWorkspaceWithinPlanLimit,
  listArchivedWorkspaces,
  listOwnedWorkspaceRows,
  listTeamMemberWorkspaceRows,
  rebuildWorkspaceRow,
  restoreWorkspaceRow,
  updateWorkspaceMetadataAndAddons,
  workspaceIsEmpty,
  type ExistingCreationRequestRow,
  type WorkspaceRow,
} from './workspaces-repo';

type CreatedWorkspace = { success: true; workspace: WorkspaceSummary };

class WorkspaceLimitError extends AppError {
  constructor(plan: string, limit: number) {
    super(
      403,
      'WORKSPACE_LIMIT_REACHED',
      `O plano ${plan} permite até ${limit} ${limit === 1 ? 'negócio ativo' : 'negócios ativos'}.`,
    );
  }
}

class CreationRequestConflictError extends AppError {
  constructor() {
    super(
      409,
      'CREATION_REQUEST_CONFLICT',
      'Este pedido de criação já foi enviado com outros dados.',
    );
  }
}

function buildCreatedWorkspaceResponse(
  existing: ExistingCreationRequestRow,
  user: { name: string; email: string },
): CreatedWorkspace {
  const recipe = getBusinessPreset(existing.preset_id);
  const addons = parseBusinessAddons(existing.addons_json);
  return {
    success: true,
    workspace: {
      id: existing.id,
      slug: existing.slug || existing.id,
      name: existing.name,
      preset_id: existing.preset_id,
      vertical: recipe.vertical,
      niche_template: existing.niche_template,
      addons,
      is_owner: true,
      role: 'owner' as const,
      modules: parseWorkspaceModules({
        preset_id: existing.preset_id,
        niche_template: existing.niche_template,
        addons,
      }),
      owner_name: user.name,
      owner_email: user.email,
      wa_configured: false,
      display_phone: null,
      created_at: existing.created_at,
    },
  };
}

function workspaceName(raw: string | undefined): string | undefined {
  const name = raw?.trim();
  if (name !== undefined && (name.length < 2 || name.length > 120))
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  return name;
}

function nicheForPreset(presetId: PresetId, niche: string | null | undefined) {
  const value = niche ?? null;
  if (!presetAllowsNiche(presetId, value))
    throw new Error('Esse tipo de negócio não combina com o que foi montado.');
  return value;
}

function mapWorkspaceRow(r: WorkspaceRow, userId: number): WorkspaceSummary {
  const isOwner = r.owner_user_id === userId || r.role === 'owner';
  const addons = parseBusinessAddons(r.addons_json);
  const publicName =
    typeof r.public_name === 'string' && r.public_name.trim() ? r.public_name.trim() : null;
  return {
    id: r.id,
    slug: r.slug || r.id,
    name: r.name,
    public_name: publicName,
    preset_id: r.preset_id,
    vertical: r.vertical,
    niche_template: r.niche_template,
    addons,
    is_owner: isOwner,
    role: r.owner_user_id === userId ? 'owner' : r.role,
    team_structure: teamStructureForPeople(r.active_people_count) ?? null,
    modules: parseWorkspaceModules({
      preset_id: r.preset_id,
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

function workspaceGrowthAddons(
  presetId: PresetId,
  nicheTemplate: string | null,
  addons: readonly GrowthAddonId[] | undefined,
): GrowthAddonId[] {
  const recipe = getBusinessPreset(presetId);
  const niche = resolveNicheTemplate(recipe.vertical, nicheTemplate);
  return [
    ...new Set(
      addons ?? [
        ...getClientVertical(recipe.vertical).defaultAddons,
        ...(niche?.defaultAddons ?? []),
      ],
    ),
  ];
}

function initialBusinessProfile(name: string, body: WorkspaceCreateInput): string {
  const { schedule_days, niche_answers, ...texts } = body.profile ?? {};
  const profile = Object.fromEntries(
    Object.entries(texts).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '',
    ),
  );
  return JSON.stringify({
    ...profile,
    ...(schedule_days?.length ? { schedule_days, hours_mode: 'scheduled' } : {}),
    ...(niche_answers && Object.keys(niche_answers).length ? { niche_answers } : {}),
    business_name: name,
  });
}

export async function createWorkspace(
  db: D1Database,
  userId: number,
  body: WorkspaceCreateInput,
  buildExtraStatements?: (params: {
    tenantId: string;
    verticals: readonly VerticalId[];
  }) => readonly D1PreparedStatement[],
): Promise<CreatedWorkspace> {
  const name = workspaceName(body.name);
  if (!name) throw new Error('Informe o nome do negócio.');
  const presetId = body.preset_id;
  const nicheTemplate = nicheForPreset(presetId, body.niche_template);
  const user = await getUserById(db, userId);
  if (user?.active !== 1) throw new Error('Usuário inativo ou não encontrado.');

  if (body.creation_request_id) {
    const existing = await findWorkspaceByCreationRequest(db, userId, body.creation_request_id);
    if (existing) {
      if (
        existing.active === 1 &&
        existing.creation_request_hash &&
        existing.creation_request_hash === body.creation_request_hash
      ) {
        return buildCreatedWorkspaceResponse(existing, user);
      }
      throw new CreationRequestConflictError();
    }
  }

  const recipe = getBusinessPreset(presetId);
  const addons = workspaceGrowthAddons(presetId, nicheTemplate, body.addons);
  const slug = generateWorkspaceSlug();
  const id = `ws-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const outcome = await insertWorkspaceWithinPlanLimit(db, {
    id,
    slug,
    name,
    botConfigJson: initialBusinessProfile(name, body),
    presetId,
    nicheTemplate,
    addons,
    createdAt: now,
    ownerUserId: userId,
    creationRequestId: body.creation_request_id,
    creationRequestHash: body.creation_request_hash,
    seedOwnerPerson: body.seed_owner_person,
    extraStatements: buildExtraStatements?.({ tenantId: id, verticals: presetVerticals(presetId) }),
  });

  if (outcome === 'duplicate_request' && body.creation_request_id) {
    const existing = await findWorkspaceByCreationRequest(db, userId, body.creation_request_id);
    if (
      existing &&
      existing.active === 1 &&
      existing.creation_request_hash &&
      existing.creation_request_hash === body.creation_request_hash
    ) {
      return buildCreatedWorkspaceResponse(existing, user);
    }
    throw new CreationRequestConflictError();
  }

  if (outcome !== 'created') {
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

/**
 * Remonta no lugar um negócio que ainda está vazio, a partir de novas respostas às perguntas de
 * criação. É a única troca de modelo que existe: com oferta, canal ou conversa, o modelo fica.
 */
export async function rebuildEmptyWorkspace(
  db: D1Database,
  tenant: Pick<Tenant, 'id' | 'slug' | 'owner_user_id'>,
  userId: number,
  body: WorkspaceCreateInput,
  buildExtraStatements?: (params: {
    tenantId: string;
    verticals: readonly VerticalId[];
  }) => readonly D1PreparedStatement[],
): Promise<{ success: true; workspace: Pick<WorkspaceSummary, 'id' | 'slug' | 'name'> }> {
  if (tenant.owner_user_id !== userId) {
    throw new AppError(
      403,
      'WORKSPACE_OWNER_ONLY',
      'Só quem criou o negócio pode montá-lo de novo.',
    );
  }
  const name = workspaceName(body.name);
  if (!name) throw new Error('Informe o nome do negócio.');
  const presetId = body.preset_id;
  const nicheTemplate = nicheForPreset(presetId, body.niche_template);
  if (!(await workspaceIsEmpty(db, tenant.id))) throw workspaceNotEmptyError();
  const rebuilt = await rebuildWorkspaceRow(db, {
    tenantId: tenant.id,
    ownerUserId: userId,
    name,
    botConfigJson: initialBusinessProfile(name, body),
    presetId,
    nicheTemplate,
    addons: workspaceGrowthAddons(presetId, nicheTemplate, body.addons),
    extraStatements: buildExtraStatements?.({
      tenantId: tenant.id,
      verticals: presetVerticals(presetId),
    }),
  });
  if (!rebuilt) throw workspaceNotEmptyError();
  return {
    success: true,
    workspace: { id: tenant.id, slug: tenant.slug ?? tenant.id, name },
  };
}

/**
 * Cresce o negócio por um caminho definido no modelo (só acréscimos: passar a vender produtos
 * junto da Agenda). Trocar o jeito de fechar continua sendo outro negócio.
 */
export async function growWorkspace(
  db: D1Database,
  tenant: Pick<Tenant, 'id' | 'owner_user_id' | 'preset_id' | 'niche_template'>,
  userId: number,
  to: PresetId,
): Promise<{ success: true; preset_id: PresetId }> {
  if (tenant.owner_user_id !== userId) {
    throw new AppError(403, 'WORKSPACE_OWNER_ONLY', 'Só quem criou o negócio pode fazer isso.');
  }
  const from = tenant.preset_id;
  if (!from || !canGrowPreset(from, to)) {
    throw new AppError(
      409,
      'WORKSPACE_GROWTH_UNAVAILABLE',
      'Esse negócio não cresce por esse caminho. Para outro jeito de vender, crie um negócio novo.',
    );
  }
  const niche = tenant.niche_template ?? null;
  const grown = await growWorkspaceRow(db, {
    tenantId: tenant.id,
    from,
    to,
    nicheTemplate: presetAllowsNiche(to, niche) ? niche : null,
  });
  if (!grown) {
    throw new AppError(
      409,
      'WORKSPACE_CHANGED',
      'O negócio mudou agora há pouco. Recarregue a página.',
    );
  }
  return { success: true, preset_id: to };
}

/**
 * Respostas do nicho salvas em Configurações: o pacote limpa o que não é dele ou está escondido.
 * Se a resposta pede um modelo que é crescimento previsto (salão passa a vender produtos), o
 * negócio cresce; qualquer outra troca de modelo é ignorada (voltar atrás seria outro negócio).
 * Devolve as respostas limpas, ou `null` quando o nicho não tem perguntas.
 */
export async function settleNicheAnswers(
  db: D1Database,
  tenant: Pick<Tenant, 'id' | 'owner_user_id' | 'preset_id' | 'niche_template'>,
  userId: number,
  answers: NicheAnswers,
  currentAnswers?: NicheAnswers,
): Promise<NicheAnswers | null> {
  if (!tenant.preset_id) return null;
  const pack = resolveNichePack(tenant.preset_id, tenant.niche_template ?? null);
  const merged: NicheAnswers = { ...(currentAnswers ?? {}), ...answers };
  const cleaned = cleanNicheAnswers(pack, merged);
  if (!Object.keys(cleaned).length) return null;
  const target = pack.presetFor(cleaned);
  if (target !== tenant.preset_id && canGrowPreset(tenant.preset_id, target))
    await growWorkspace(db, tenant, userId, target);
  return cleaned;
}

function workspaceNotEmptyError() {
  return new AppError(
    409,
    'WORKSPACE_NOT_EMPTY',
    'Esse negócio já começou a funcionar. Para outro jeito de vender, crie um negócio novo.',
  );
}

export async function getWorkspaceDetails(
  db: D1Database,
  tenant: Tenant,
  isOwner: boolean,
): Promise<{ workspace: WorkspaceDetails }> {
  const owner = tenant.owner_user_id ? await getUserById(db, tenant.owner_user_id) : null;
  return {
    workspace: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      preset_id: tenant.preset_id,
      vertical: tenant.vertical,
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
): Promise<{ success: true }> {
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

/** Guarda o negócio sem apagar nada. Exige os canais desligados e a cobrança resolvida. */
export async function archiveWorkspace(db: D1Database, ownerUserId: number, tenantId: string) {
  const obstacles = await archiveObstacles(db, tenantId, ownerUserId);
  if (obstacles?.connected)
    throw new AppError(
      409,
      'WORKSPACE_CONNECTED',
      'Desconecte o WhatsApp e o Instagram deste negócio antes de arquivar.',
    );
  if (obstacles?.renews)
    throw new AppError(
      409,
      'PLAN_RENEWS',
      'Este é seu único negócio e o plano ainda renova. Cancele a renovação em Plano e cobrança antes de arquivar.',
    );
  if (!obstacles || !(await archiveWorkspaceRow(db, tenantId, ownerUserId)))
    throw new AppError(409, 'ARCHIVE_FAILED', 'Não deu para arquivar agora. Tente de novo.');
}

/** Traz um negócio arquivado de volta, se couber no plano. */
export async function restoreWorkspace(db: D1Database, ownerUserId: number, slug: string) {
  if (await restoreWorkspaceRow(db, slug, ownerUserId)) return;
  const archived = await listArchivedWorkspaces(db, ownerUserId);
  if (!archived.some((item) => item.slug === slug))
    throw new AppError(404, 'WORKSPACE_NOT_FOUND', 'Este negócio não está arquivado.');
  const offer = await accountOffer(db, ownerUserId);
  if (offer?.workspaces != null) throw new WorkspaceLimitError(offer.name, offer.workspaces);
  throw new AppError(409, 'RESTORE_FAILED', 'Não deu para trazer de volta agora. Tente de novo.');
}
