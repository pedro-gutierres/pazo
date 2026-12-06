import { handleAttendanceActivation } from '../attendance';
import { AppError } from '../shared/errors';
import type { Env, Tenant, WorkspaceSummary } from '../shared/types';
import { generateWorkspaceSlug } from '../shared/slug';
import { getUserById } from './users-repo';
import { authenticateAccount, requireSession } from './api-auth';
import { isSuperAdminAuthorized } from './auth';
import { jsonResponse, readJsonBody } from '../shared/http';
import { accountOffer } from '../billing';
import type { AddonId, VerticalId } from '../shared/vertical-contract';
import {
  defaultWorkspaceModules,
  parseBusinessAddons,
  parseWorkspaceModules,
  type WorkspaceModules,
} from './workspace-modules';
import { workspaceBody, type WorkspaceInput } from './workspace-contract';
import { tenantConfig } from './access';
import { syncSoloProfessional } from '../agenda';
import type { RequestPortalContext } from './portal-host';
import { hasAccountTeamMembersOrInvites } from './team-access-repo';
import {
  countActiveWorkspaceProfessionals,
  findFirstOwnedWorkspace,
  findWorkspaceConfigAndNiche,
  insertWorkspaceWithinPlanLimit,
  listOwnedWorkspaceRows,
  listTeamMemberWorkspaceRows,
  updateWorkspaceMetadataAndAddons,
  type WorkspaceRow,
} from './workspaces-repo';

import { handleTrackingRoutes } from '../routes/tracking-routes';
import { workspaceCrmRoutes } from '../routes/crm-routes';

class WorkspaceLimitError extends AppError {
  constructor(plan: string, limit: number) {
    super(
      403,
      'WORKSPACE_LIMIT_REACHED',
      `O plano ${plan} permite até ${limit} ${limit === 1 ? 'negócio ativo' : 'negócios ativos'}.`,
    );
  }
}

const workspaceBodyLimit = 32 * 1024;

function workspaceInput(body: WorkspaceInput) {
  const name = body.name?.trim();
  if (name !== undefined && (name.length < 2 || name.length > 120))
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  return {
    name,
    vertical: body.vertical,
    niche_template: body.niche_template,
    addons: body.addons,
    modules: body.modules,
  };
}

function modulesToVerticalAndAddons(
  modules: WorkspaceModules,
  explicitVertical?: VerticalId,
): { vertical: VerticalId; addons: AddonId[]; nicheTemplate: string | null } {
  const vertical: VerticalId =
    explicitVertical ?? (modules.agenda ? 'agenda' : modules.crm ? 'consultive' : 'store');
  const addons: AddonId[] = [];
  if (modules.agenda && vertical !== 'agenda') addons.push('agenda');
  if (modules.crm) addons.push('crm');
  if (modules.followup) addons.push('followup');
  if (modules.tracking) addons.push('tracking');
  return {
    vertical,
    addons,
    nicheTemplate: modules.health ? 'health_clinic' : null,
  };
}

function mapWorkspaceRow(r: WorkspaceRow, userId: number): WorkspaceSummary {
  const isOwner = r.owner_user_id === userId || r.role === 'owner';
  const addons = parseBusinessAddons(r.addons_json);
  return {
    id: r.id,
    slug: r.slug || r.id,
    name: r.name,
    vertical: r.vertical,
    niche_template: r.niche_template,
    addons,
    is_owner: isOwner,
    role: r.owner_user_id === userId ? 'owner' : r.role,
    team_structure:
      r.team_structure === 'solo' || r.team_structure === 'team' ? r.team_structure : null,
    modules: parseWorkspaceModules({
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

export async function createWorkspace(db: D1Database, userId: number, body: WorkspaceInput) {
  const { name, vertical, niche_template, addons, modules } = workspaceInput(body);
  if (!name) throw new Error('Informe o nome do negócio.');
  const user = await getUserById(db, userId);
  if (user?.active !== 1) throw new Error('Usuário inativo ou não encontrado.');

  const config = { business_name: name };
  const workspaceModules = { ...defaultWorkspaceModules, agenda: false, ...modules };
  const derived = modulesToVerticalAndAddons(workspaceModules, vertical);
  const nextVertical = vertical ?? derived.vertical;
  const nextAddons = addons ? [...new Set(addons)] : derived.addons;
  const nextNiche = niche_template !== undefined ? niche_template : derived.nicheTemplate;
  const finalModules = parseWorkspaceModules({
    vertical: nextVertical,
    niche_template: nextNiche,
    addons: nextAddons,
  });
  const slug = generateWorkspaceSlug();
  const id = `ws-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const created = await insertWorkspaceWithinPlanLimit(db, {
    id,
    slug,
    name,
    botConfigJson: JSON.stringify(config),
    vertical: nextVertical,
    nicheTemplate: nextNiche,
    addons: nextAddons,
    createdAt: now,
    ownerUserId: userId,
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
      vertical: nextVertical,
      niche_template: nextNiche,
      addons: nextAddons,
      is_owner: true,
      role: 'owner' as const,
      modules: finalModules,
      owner_name: user.name,
      owner_email: user.email,
      wa_configured: false,
      display_phone: null,
      created_at: now,
    },
  };
}

async function getWorkspaceDetails(db: D1Database, tenant: Tenant, isOwner: boolean) {
  const [owner, activeProfessionalsCount] = await Promise.all([
    tenant.owner_user_id ? getUserById(db, tenant.owner_user_id) : null,
    countActiveWorkspaceProfessionals(db, tenant.id),
  ]);
  return {
    workspace: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      vertical: tenant.vertical ?? 'agenda',
      niche_template: tenant.niche_template ?? null,
      addons: tenant.addons ?? [],
      created_at: tenant.created_at,
      modules: parseWorkspaceModules(tenant),
      is_owner: isOwner,
      owner_name: owner?.name,
      owner_email: owner?.email,
      active_professionals_count: activeProfessionalsCount,
    },
  };
}

async function updateWorkspace(db: D1Database, tenant: Tenant, body: WorkspaceInput) {
  const { name, vertical, niche_template, addons, modules } = workspaceInput(body);
  const currentModules = parseWorkspaceModules(tenant);
  const currentAddons = new Set<AddonId>(tenant.addons ?? []);
  let nextVertical: VerticalId | null = vertical ?? null;
  let updateNicheTemplate = niche_template !== undefined;
  let nextNicheTemplate: string | null = niche_template ?? null;
  const addonsToEnable = new Set<AddonId>();
  const addonsToDisable = new Set<AddonId>();

  if (addons !== undefined) {
    const target = new Set<AddonId>(addons);
    for (const addon of target) {
      if (!currentAddons.has(addon)) addonsToEnable.add(addon);
    }
    for (const addon of currentAddons) {
      if (!target.has(addon)) addonsToDisable.add(addon);
    }
  } else if (modules) {
    const nextModules = { ...currentModules, ...modules };
    const derived = modulesToVerticalAndAddons(nextModules, vertical);
    nextVertical = derived.vertical;
    const target = new Set<AddonId>(derived.addons);
    for (const addon of target) {
      if (!currentAddons.has(addon)) addonsToEnable.add(addon);
    }
    for (const addon of currentAddons) {
      if (!target.has(addon)) addonsToDisable.add(addon);
    }
    if (Object.hasOwn(modules, 'health')) {
      updateNicheTemplate = true;
      nextNicheTemplate = modules.health
        ? 'health_clinic'
        : tenant.niche_template === 'health_clinic'
          ? null
          : (tenant.niche_template ?? null);
    }
  }

  const updated = await updateWorkspaceMetadataAndAddons(db, {
    tenantId: tenant.id,
    name: name ?? null,
    vertical: nextVertical,
    nicheTemplate: nextNicheTemplate,
    updateNicheTemplate,
    addonsToEnable: [...addonsToEnable],
    addonsToDisable: [...addonsToDisable],
  });
  if (!updated) throw new Error('Negócio inativo ou não encontrado.');
  if ((modules && Object.hasOwn(modules, 'health')) || niche_template !== undefined) {
    const freshRow = await findWorkspaceConfigAndNiche(db, tenant.id);
    if (freshRow) {
      const cfg = tenantConfig({ ...tenant, business_profile: freshRow.business_profile });
      if (cfg.team_structure === 'solo') {
        const nextHealth = freshRow.niche_template === 'health_clinic';
        try {
          await syncSoloProfessional(db, tenant.id, cfg, nextHealth);
        } catch {}
      }
    }
  }
  return { success: true };
}

export async function handleWorkspaceRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  const path = url.pathname;
  if (path !== '/api/workspaces' && !path.startsWith('/api/workspace/')) return null;
  const method = request.method;
  try {
    if (path === '/api/workspaces') {
      const account = await authenticateAccount(request, env, portal);
      if ('response' in account) return account.response;
      const { user } = account;
      if (isSuperAdminAuthorized(user.email, user.role, env)) {
        return jsonResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);
      }
      if (method === 'GET') {
        const [workspaces, hasTeamDirectory] = await Promise.all([
          listUserWorkspaces(env.DB, user.id, account.portal),
          account.portal.kind === 'main'
            ? hasActiveTeamDirectory(env.DB, user.id)
            : Promise.resolve(false),
        ]);
        return jsonResponse({ workspaces, userSlug: user.slug, hasTeamDirectory });
      }
      if (method === 'POST') {
        if (account.portal.kind === 'team') {
          return jsonResponse(
            { error: 'Novos negócios só podem ser criados pelo titular no painel principal.' },
            403,
          );
        }
        const body = await readJsonBody(request, workspaceBody, workspaceBodyLimit);
        return jsonResponse(await createWorkspace(env.DB, user.id, body), 201);
      }
      return jsonResponse({ error: 'Método não permitido.' }, 405);
    }

    const context = await requireSession(request, env, portal);
    if ('response' in context) return context.response;
    const crm = await workspaceCrmRoutes(
      request,
      env,
      url,
      context.tenant,
      context.canManageWorkspace,
      { id: context.user.id, name: context.user.name || 'Equipe' },
      ctx,
    );
    if (crm) return crm;
    if (!context.canManageWorkspace) {
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
    }
    const { tenant, user } = context;
    const tracking = await handleTrackingRoutes(request, env, path, tenant);
    if (tracking) return tracking;
    if (path === '/api/workspace/settings') {
      if (method === 'GET')
        return jsonResponse(await getWorkspaceDetails(env.DB, tenant, context.canManageBilling));
      if (method === 'PATCH') {
        const body = await readJsonBody(request, workspaceBody, workspaceBodyLimit);
        return jsonResponse(await updateWorkspace(env.DB, tenant, body));
      }
    }
    if (path === '/api/workspace/operational') {
      return await handleAttendanceActivation(request, env, tenant, user.id);
    }
    return jsonResponse({ error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    if (error instanceof AppError) throw error;
    const message =
      error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
    return jsonResponse({ error: message }, 400);
  }
}

/** Primeiro espaço de trabalho ativo do titular, o mais antigo. */
export function firstOwnedWorkspace(db: D1Database, userId: number) {
  return findFirstOwnedWorkspace(db, userId);
}
