import { handleAttendanceActivation } from '../attendance/activation';
import type { Env, Tenant, WorkspaceRole, WorkspaceSummary } from '../shared/types';
import { generateWorkspaceSlug } from '../shared/slug';
import { getUserById } from '../db';
import { authenticateAccount, requireSession } from './api-auth';
import { isSuperAdminAuthorized } from './auth';
import { jsonResponse } from '../shared/http';
import { accountOffer, effectiveAccountOfferId } from '../billing/plans';
import {
  defaultWorkspaceModules,
  parseWorkspaceModules,
  validModulePatch,
} from './workspace-modules';
import { tenantConfig } from './access';
import { syncSoloProfessional } from '../agenda/solo';
import type { RequestPortalContext } from './portal-host';
import { teamMemberHasWorkspaceSql } from './team-access';

import { handleTrackingRoutes } from '../routes/tracking';
import { workspaceCrmRoutes } from '../routes/crm';

class WorkspaceLimitError extends Error {
  constructor(plan: string, limit: number) {
    super(
      `O plano ${plan} permite até ${limit} ${limit === 1 ? 'negócio ativo' : 'negócios ativos'}.`,
    );
  }
}

function workspaceInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new Error('Dados do negócio inválidos.');
  const { name, modules } = body as Record<string, unknown>;
  if (
    name !== undefined &&
    (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120)
  ) {
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  }
  if (modules !== undefined && !validModulePatch(modules)) throw new Error('Módulos inválidos.');
  return { name: name?.trim(), modules };
}

type WorkspaceRow = {
  id: string;
  slug: string | null;
  name: string;
  modules_json: string | null;
  team_structure: string | null;
  owner_user_id: number | null;
  phone_number_id: string;
  wa_display_phone: string | null;
  created_at: string;
  role: WorkspaceRole;
  owner_name: string | null;
  owner_email: string | null;
};

function mapWorkspaceRow(r: WorkspaceRow, userId: number): WorkspaceSummary {
  const isConfigured = Boolean(r.phone_number_id && !r.phone_number_id.startsWith('unconfigured:'));
  const isOwner = r.owner_user_id === userId || r.role === 'owner';
  return {
    id: r.id,
    slug: r.slug || r.id,
    name: r.name,
    is_owner: isOwner,
    role: r.owner_user_id === userId ? 'owner' : r.role,
    team_structure:
      r.team_structure === 'solo' || r.team_structure === 'team' ? r.team_structure : null,
    modules: parseWorkspaceModules(r),
    owner_name: r.owner_name ?? undefined,
    owner_email: r.owner_email ?? undefined,
    wa_configured: isConfigured,
    display_phone: r.wa_display_phone || null,
    created_at: r.created_at,
  };
}

export async function hasActiveTeamDirectory(
  db: D1Database,
  ownerUserId: number,
): Promise<boolean> {
  const row = await db
    .prepare(`
    SELECT 1 AS found FROM account_teams at
    WHERE at.owner_user_id = ?1 AND (
      EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = at.id)
      OR EXISTS (SELECT 1 FROM team_invites ti WHERE ti.team_id = at.id)
    )
    LIMIT 1
  `)
    .bind(ownerUserId)
    .first<{ found: number }>();
  return Boolean(row?.found);
}

export async function listUserWorkspaces(
  db: D1Database,
  userId: number,
  portal?: RequestPortalContext,
): Promise<WorkspaceSummary[]> {
  if (portal?.kind === 'unknown_subdomain') return [];

  if (portal?.kind === 'team') {
    if (portal.team.owner_user_id === userId) {
      const { results } = await db
        .prepare(`
        SELECT
          t.id, t.slug, t.name, t.modules_json,
          CASE WHEN json_valid(t.bot_config) THEN json_extract(t.bot_config, '$.team_structure') ELSE NULL END AS team_structure,
          t.owner_user_id, t.phone_number_id, t.wa_display_phone, t.created_at,
          'owner' AS role,
          u.name AS owner_name, u.email AS owner_email
        FROM tenants t
        LEFT JOIN users u ON u.id = t.owner_user_id
        WHERE t.owner_user_id = ?1 AND t.active = 1
        ORDER BY t.created_at DESC, t.id
      `)
        .bind(userId)
        .all<WorkspaceRow>();
      return results.map((r) => mapWorkspaceRow(r, userId));
    }

    const { results } = await db
      .prepare(`
      SELECT
        t.id, t.slug, t.name, t.modules_json,
        CASE WHEN json_valid(t.bot_config) THEN json_extract(t.bot_config, '$.team_structure') ELSE NULL END AS team_structure,
        t.owner_user_id, t.phone_number_id, t.wa_display_phone, t.created_at,
        tm.role AS role,
        u.name AS owner_name, u.email AS owner_email
      FROM tenants t
      JOIN team_members tm ON tm.team_id = ?2 AND tm.user_id = ?1
      LEFT JOIN users u ON u.id = t.owner_user_id
      WHERE t.owner_user_id = ?3 AND t.active = 1
        AND ${teamMemberHasWorkspaceSql('t', '?1', undefined, '?2')}
      ORDER BY t.created_at DESC, t.id
    `)
      .bind(userId, portal.team.id, portal.team.owner_user_id)
      .all<WorkspaceRow>();
    return results.map((r) => mapWorkspaceRow(r, userId));
  }

  const { results } = await db
    .prepare(`
    SELECT
      t.id, t.slug, t.name, t.modules_json,
      CASE WHEN json_valid(t.bot_config) THEN json_extract(t.bot_config, '$.team_structure') ELSE NULL END AS team_structure,
      t.owner_user_id, t.phone_number_id, t.wa_display_phone, t.created_at,
      'owner' AS role,
      u.name AS owner_name, u.email AS owner_email
    FROM tenants t
    LEFT JOIN users u ON u.id = t.owner_user_id
    WHERE t.owner_user_id = ?1 AND t.active = 1
    ORDER BY t.created_at DESC, t.id
  `)
    .bind(userId)
    .all<WorkspaceRow>();
  return results.map((r) => mapWorkspaceRow(r, userId));
}

export async function createWorkspace(db: D1Database, userId: number, body: unknown) {
  const { name, modules } = workspaceInput(body);
  if (!name) throw new Error('Informe o nome do negócio.');
  const user = await getUserById(db, userId);
  if (user?.active !== 1) throw new Error('Usuário inativo ou não encontrado.');

  const config = { business_name: name };
  const workspaceModules = { ...defaultWorkspaceModules, agenda: false, ...modules };
  const slug = generateWorkspaceSlug();
  const id = `ws-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const created = await db
    .prepare(`
    INSERT INTO tenants (id,slug,name,phone_number_id,contact_email,bot_config,modules_json,
      schedule_mode,owner_user_id,created_at)
    SELECT ?1,?2,?3,?4,u.email,?5,?6,'pazo',u.id,?7
    FROM users u JOIN plan_offers o ON o.id=${effectiveAccountOfferId}
    WHERE u.id=?8 AND u.active=1 AND (o.workspaces IS NULL OR
      (SELECT COUNT(*) FROM tenants WHERE owner_user_id=u.id AND active=1)<o.workspaces)
  `)
    .bind(
      id,
      slug,
      name,
      `unconfigured:${id}`,
      JSON.stringify(config),
      JSON.stringify(workspaceModules),
      now,
      userId,
    )
    .run();

  if (!created.meta.changes) {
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
      is_owner: true,
      role: 'owner' as const,
      modules: workspaceModules,
      owner_name: user.name,
      owner_email: user.email,
      wa_configured: false,
      display_phone: null,
      created_at: now,
    },
  };
}

async function getWorkspaceDetails(db: D1Database, tenant: Tenant, isOwner: boolean) {
  const [owner, proRow] = await Promise.all([
    tenant.owner_user_id ? getUserById(db, tenant.owner_user_id) : null,
    db
      .prepare('SELECT COUNT(*) AS total FROM professionals WHERE tenant_id = ?1 AND active = 1')
      .bind(tenant.id)
      .first<{ total: number }>(),
  ]);
  return {
    workspace: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      created_at: tenant.created_at,
      modules: parseWorkspaceModules(tenant),
      is_owner: isOwner,
      owner_name: owner?.name,
      owner_email: owner?.email,
      active_professionals_count: Number(proRow?.total ?? 0),
    },
  };
}

async function updateWorkspace(db: D1Database, tenant: Tenant, body: unknown) {
  const { name, modules } = workspaceInput(body);
  const result = await db
    .prepare(`
    UPDATE tenants SET name=COALESCE(?1,name),
      modules_json=CASE WHEN ?2 IS NULL THEN modules_json ELSE json_patch(
        json_patch(?3,CASE WHEN json_valid(modules_json) THEN modules_json ELSE '{}' END),?2) END
    WHERE id=?4 AND active=1
  `)
    .bind(
      name ?? null,
      modules ? JSON.stringify(modules) : null,
      JSON.stringify(defaultWorkspaceModules),
      tenant.id,
    )
    .run();
  if (!result.meta.changes) throw new Error('Negócio inativo ou não encontrado.');
  if (modules && Object.hasOwn(modules, 'health')) {
    const freshRow = await db
      .prepare('SELECT bot_config, modules_json FROM tenants WHERE id = ?1')
      .bind(tenant.id)
      .first<{ bot_config: string; modules_json: string }>();
    if (freshRow) {
      const cfg = tenantConfig({ ...tenant, bot_config: freshRow.bot_config });
      if (cfg.team_structure === 'solo') {
        const nextHealth =
          parseWorkspaceModules({ modules_json: freshRow.modules_json }).health === true;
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
        return jsonResponse(await createWorkspace(env.DB, user.id, await request.json()), 201);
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
      if (method === 'PATCH')
        return jsonResponse(await updateWorkspace(env.DB, tenant, await request.json()));
    }
    if (path === '/api/workspace/operational') {
      return await handleAttendanceActivation(request, env, tenant, user.id);
    }
    return jsonResponse({ error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    if (error instanceof WorkspaceLimitError) {
      return jsonResponse({ error: error.message, code: 'WORKSPACE_LIMIT_REACHED' }, 403);
    }
    const message =
      error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
    return jsonResponse({ error: message }, 400);
  }
}

/** Primeiro espaço de trabalho ativo do titular, o mais antigo. */
export function firstOwnedWorkspace(db: D1Database, userId: number) {
  return db
    .prepare(
      'SELECT t.* FROM tenants t WHERE t.owner_user_id = ?1 AND t.active = 1 ORDER BY t.created_at ASC LIMIT 1',
    )
    .bind(userId)
    .first<Tenant>();
}
