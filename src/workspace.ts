import { instagramAccountForWorkspace } from './repositories/instagram-accounts';
import type { Env, Tenant, WorkspaceMemberItem, WorkspaceRole, WorkspaceSummary } from "./types";
import { generateWorkspaceSlug } from "./slug";
import { getTenantById, getUserByEmail, getUserById } from "./db";
import { authenticateAccount, requireSession } from "./api-auth";
import { isSuperAdminAuthorized } from "./auth";
import { jsonResponse } from "./http";
import { accountOffer, effectiveAccountOfferId } from "./plans";
import { loadWorkspaceAccess, publicWorkspaceAccess } from "./onboarding";
import { defaultWorkspaceModules, parseWorkspaceModules, validModulePatch } from "./workspace-modules";

import { applyWorkspaceTemplate, getWorkspaceTemplate, templateConfig } from './workspace-templates';
import { handleTrackingRoutes } from './routes/tracking';
import { workspaceCrmRoutes } from './routes/crm';

class WorkspaceTemplateError extends Error {}

class WorkspaceLimitError extends Error {
  constructor(plan: string, limit: number) {
    super(`O plano ${plan} permite até ${limit} ${limit === 1 ? 'negócio ativo' : 'negócios ativos'}.`);
  }
}

function workspaceInput(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Dados do negócio inválidos.');
  const { name, modules } = body as Record<string, unknown>;
  if (name !== undefined && (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120)) {
    throw new Error('O nome do negócio deve ter entre 2 e 120 caracteres.');
  }
  if (modules !== undefined && !validModulePatch(modules)) throw new Error('Módulos inválidos.');
  return { name: name?.trim(), modules };
}

export async function listUserWorkspaces(db: D1Database, userId: number): Promise<WorkspaceSummary[]> {
  const query = `
    SELECT
      t.id,
      t.slug,
      t.name,
      t.modules_json,
      t.owner_user_id,
      t.phone_number_id,
      t.wa_display_phone,
      t.created_at,
      wm.role,
      u.name AS owner_name,
      u.email AS owner_email
    FROM tenants t
    LEFT JOIN workspace_members wm ON wm.workspace_id = t.id AND wm.user_id = ?1
    LEFT JOIN users u ON u.id = t.owner_user_id
    WHERE (t.owner_user_id = ?1 OR wm.user_id = ?1) AND t.active = 1
    ORDER BY (t.owner_user_id = ?1 OR wm.role = 'owner') DESC, t.created_at DESC, t.id
  `;
  const { results } = await db.prepare(query).bind(userId).all<{
    id: string;
    slug: string | null;
    name: string;
    modules_json: string | null;
    owner_user_id: number | null;
    phone_number_id: string;
    wa_display_phone: string | null;
    created_at: string;
    role: WorkspaceRole;
    owner_name: string | null;
    owner_email: string | null;
  }>();

  return results.map((r) => {
    const isConfigured = Boolean(r.phone_number_id && !r.phone_number_id.startsWith("unconfigured:"));
    return {
      id: r.id,
      slug: r.slug || r.id,
      name: r.name,
      is_owner: r.owner_user_id === userId || r.role === "owner",
      role: r.owner_user_id === userId ? "owner" : r.role,
      modules: parseWorkspaceModules(r),
      owner_name: r.owner_name ?? undefined,
      owner_email: r.owner_email ?? undefined,
      wa_configured: isConfigured,
      display_phone: r.wa_display_phone || null,
      created_at: r.created_at,
    };
  });
}

export async function createWorkspace(db: D1Database, userId: number, body: unknown) {
  const { name, modules } = workspaceInput(body);
  const { templateId } = body as { templateId?: unknown };
  if (templateId !== undefined && (typeof templateId !== 'string' || !templateId)) throw new Error('Template inválido.');
  if (!name) throw new Error('Informe o nome do negócio.');
  const user = await getUserById(db, userId);
  if (!user || user.active !== 1) throw new Error('Usuário inativo ou não encontrado.');

  const template = templateId ? await getWorkspaceTemplate(db, userId, templateId) : null;
  if (templateId && !template) throw new WorkspaceTemplateError('Template não encontrado.');
  const config = template ? templateConfig(template, name) : { clinic_name: name };
  const inheritedModules = template ? parseWorkspaceModules(template) : { ...defaultWorkspaceModules, agenda: false };
  const workspaceModules = { ...inheritedModules, ...modules };
  const slug = generateWorkspaceSlug();
  const id = `ws-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const [created] = await db.batch([
    db.prepare(`
      INSERT INTO tenants (id,slug,name,phone_number_id,contact_email,bot_config,modules_json,
        schedule_mode,owner_user_id,created_at)
      SELECT ?1,?2,?3,?4,u.email,?5,?6,'pazo',u.id,?7
      FROM users u JOIN plan_offers o ON o.id=${effectiveAccountOfferId}
      WHERE u.id=?8 AND u.active=1 AND (o.workspaces IS NULL OR
        (SELECT COUNT(*) FROM tenants WHERE owner_user_id=u.id AND active=1)<o.workspaces)
    `).bind(id, slug, name, `unconfigured:${id}`, JSON.stringify(config),
      JSON.stringify(workspaceModules), now, userId),
    db.prepare(`
      INSERT INTO workspace_members (workspace_id,user_id,role,created_at)
      SELECT id,owner_user_id,'owner',?3 FROM tenants WHERE id=?1 AND owner_user_id=?2
    `).bind(id, userId, now),
  ]);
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
      role: "owner" as const,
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
  const [owner, members, { results: invites }] = await Promise.all([
    tenant.owner_user_id ? getUserById(db, tenant.owner_user_id) : null,
    listWorkspaceMembers(db, tenant.id),
    db.prepare(`SELECT id,email,role,created_at FROM workspace_invites
      WHERE workspace_id=?1 ORDER BY created_at DESC`).bind(tenant.id).all(),
  ]);
  return {
    workspace: {
      id: tenant.id, slug: tenant.slug, name: tenant.name, created_at: tenant.created_at,
      modules: parseWorkspaceModules(tenant),
      is_owner: isOwner, owner_name: owner?.name, owner_email: owner?.email,
    },
    members, invites,
  };
}

async function updateWorkspace(db: D1Database, tenant: Tenant, body: unknown) {
  const { name, modules } = workspaceInput(body);
  const result = await db.prepare(`
    UPDATE tenants SET name=COALESCE(?1,name),
      bot_config=CASE WHEN ?1 IS NULL THEN bot_config ELSE
        json_set(CASE WHEN json_valid(bot_config) THEN bot_config ELSE '{}' END,'$.clinic_name',?1) END,
      modules_json=CASE WHEN ?2 IS NULL THEN modules_json ELSE json_patch(
        json_patch(?3,CASE WHEN json_valid(modules_json) THEN modules_json ELSE '{}' END),?2) END
    WHERE id=?4 AND active=1
  `).bind(name ?? null, modules ? JSON.stringify(modules) : null,
    JSON.stringify(defaultWorkspaceModules), tenant.id).run();
  if (!result.meta.changes) throw new Error('Negócio inativo ou não encontrado.');
  return { success: true };
}

async function listWorkspaceMembers(db: D1Database, workspaceId: string): Promise<WorkspaceMemberItem[]> {
  const query = `
    SELECT wm.id, wm.user_id, u.name, u.email, wm.role, wm.created_at
    FROM workspace_members wm
    JOIN users u ON u.id = wm.user_id
    WHERE wm.workspace_id = ?1
    ORDER BY (wm.role = 'owner') DESC, wm.created_at ASC
  `;
  const { results } = await db.prepare(query).bind(workspaceId).all<{
    id: number;
    user_id: number;
    name: string;
    email: string;
    role: "owner" | "admin" | "member";
    created_at: string;
  }>();

  return results;
}

async function addWorkspaceMember(
  db: D1Database, workspaceId: string, userId: number, email: string, role: "admin" | "member" = "member"
) {
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("Informe um e-mail válido.");
  }
  if (role !== "admin" && role !== "member") throw new Error("Permissão inválida.");

  const existingUser = await getUserByEmail(db, cleanEmail);
  if (existingUser) {
    const existingMember = await db.prepare(
      "SELECT id FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2"
    ).bind(workspaceId, existingUser.id).first();

    if (existingMember) {
      throw new Error("Este usuário já possui acesso a este workspace.");
    }
  }

  // O convite só se torna acesso depois do aceite pelo destinatário.
  const inviteId = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by_user_id, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT(workspace_id, email) DO UPDATE SET role = excluded.role, invited_by_user_id = excluded.invited_by_user_id, created_at = excluded.created_at
  `).bind(inviteId, workspaceId, cleanEmail, role, userId, now).run();

  return {
    success: true,
    message: `Convite enviado para ${cleanEmail}. O acesso ficará pendente até o aceite na página Conta.`,
  };
}

export async function listAccountWorkspaceInvites(db: D1Database, userId: number) {
  const user = await getUserById(db, userId);
  if (!user) return [];
  const { results } = await db.prepare(`
    SELECT i.id, i.workspace_id, t.name AS workspace_name, i.role, i.created_at,
      sender.name AS invited_by_name
    FROM workspace_invites i
    JOIN tenants t ON t.id = i.workspace_id
    JOIN users sender ON sender.id = i.invited_by_user_id
    WHERE lower(i.email) = lower(?1) AND t.active = 1
      AND NOT EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = i.workspace_id AND wm.user_id = ?2)
    ORDER BY i.created_at DESC
  `).bind(user.email, userId).all<{
    id: string; workspace_id: string; workspace_name: string; role: "admin" | "member";
    created_at: string; invited_by_name: string;
  }>();
  return results;
}

export async function acceptWorkspaceInvite(db: D1Database, userId: number, inviteId: string) {
  const user = await getUserById(db, userId);
  if (!user) throw new Error("Usuário não encontrado.");
  const invite = await db.prepare(`
    SELECT i.id, i.workspace_id, i.role, t.slug, t.active
    FROM workspace_invites i JOIN tenants t ON t.id = i.workspace_id
    WHERE i.id = ?1 AND lower(i.email) = lower(?2)
  `).bind(inviteId, user.email).first<{
    id: string; workspace_id: string; role: "admin" | "member"; slug: string | null; active: number;
  }>();
  if (!invite || invite.active !== 1) throw new Error("Convite não encontrado.");

  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, created_at)
      VALUES (?1, ?2, ?3, ?4)`).bind(invite.workspace_id, userId, invite.role, new Date().toISOString()),
    db.prepare("DELETE FROM workspace_invites WHERE id = ?1 AND lower(email) = lower(?2)").bind(inviteId, user.email),
  ]);
  return { success: true, workspaceSlug: invite.slug || invite.workspace_id };
}

async function revokeWorkspaceMember(db: D1Database, tenant: Tenant, userId: number, targetUserId: number) {
  if (targetUserId === tenant.owner_user_id || targetUserId === userId) {
    throw new Error('Não é possível revogar este acesso.');
  }
  await db.prepare("DELETE FROM workspace_members WHERE workspace_id=?1 AND user_id=?2 AND role!='owner'")
    .bind(tenant.id, targetUserId).run();
  return { success: true, message: 'Acesso revogado com sucesso.' };
}

async function updateOperational(request: Request, env: Env, tenant: Tenant) {
  const body = await request.json() as { enabled?: unknown; channels?: unknown } | null;
  if (typeof body?.enabled !== 'boolean') return jsonResponse({ error: 'enabled deve ser booleano.' }, 400);
  const instagram = body.enabled ? await instagramAccountForWorkspace(env.DB,tenant.id) : null;
  const access = publicWorkspaceAccess(tenant, instagram);
  if (body.enabled && !access.can_activate) {
    return jsonResponse({ error: 'Conclua os itens pendentes antes de ativar a IA.', access }, 409);
  }
  if (body.enabled) {
    const ready = (['whatsapp', 'instagram'] as const).filter(channel => access.channels[channel].ready);
    const channels = body.channels;
    if (!Array.isArray(channels) || channels.length !== ready.length || !ready.every(channel => channels.includes(channel))) {
      return jsonResponse({ error: 'Revise os canais que vão começar a responder.', access }, 409);
    }
  }
  const result = body.enabled
    ? await env.DB.prepare(`UPDATE tenants SET operational_enabled=1 WHERE id=?1 AND active=1
        AND bot_config IS ?2 AND modules_json IS ?3 AND agenda_ready_at IS ?4 AND schedule_mode IS ?5
        AND phone_number_id IS ?6 AND access_token_enc IS ?7 AND whatsapp_diagnosed_at IS ?8
        AND (?9 IS NULL OR EXISTS (SELECT 1 FROM channel_accounts a WHERE a.id=?9 AND a.tenant_id=tenants.id
          AND a.channel='instagram' AND a.status='connected' AND a.connection_version=?10 AND a.access_token_enc <> ''))
        AND NOT EXISTS (SELECT 1 FROM channel_accounts a WHERE a.tenant_id=tenants.id AND a.channel='instagram'
          AND a.status='connected' AND a.access_token_enc <> '' AND a.id IS NOT ?9)`)
        .bind(tenant.id, tenant.bot_config, tenant.modules_json ?? null, tenant.agenda_ready_at ?? null,
          tenant.schedule_mode ?? null, tenant.phone_number_id, tenant.access_token_enc ?? null, tenant.whatsapp_diagnosed_at ?? null,
          access.channels.instagram.connected ? instagram?.id : null,
          access.channels.instagram.connected ? instagram?.connection_version : null).run()
    : await env.DB.prepare('UPDATE tenants SET operational_enabled=0 WHERE id=?1 AND active=1').bind(tenant.id).run();
  const updated = await getTenantById(env.DB, tenant.id);
  const updatedAccess = await loadWorkspaceAccess(env.DB,updated ?? tenant);
  if (!result.meta.changes) return jsonResponse({ error: 'O negócio mudou. Confira os dados e tente novamente.', access: updatedAccess }, 409);
  return jsonResponse({ success: true, access: updatedAccess });
}

export async function handleWorkspaceRoutes(request: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (path !== '/api/workspaces' && !path.startsWith('/api/workspace/')) return null;
  const method = request.method;
  try {
    const acceptInvite = /^\/api\/workspace\/invites\/([^/]+)\/accept$/.exec(path);
    if (path === '/api/workspaces' || path === '/api/workspace/invites' || acceptInvite) {
      const account = await authenticateAccount(request, env);
      if ('response' in account) return account.response;
      const { user } = account;
      if (isSuperAdminAuthorized(user.email, user.role, env)) {
        return jsonResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);
      }
      if (path === '/api/workspaces' && method === 'GET') {
        return jsonResponse({ workspaces: await listUserWorkspaces(env.DB, user.id), userSlug: user.slug });
      }
      if (path === '/api/workspaces' && method === 'POST') {
        return jsonResponse(await createWorkspace(env.DB, user.id, await request.json()), 201);
      }
      if (path === '/api/workspace/invites' && method === 'GET') {
        return jsonResponse({ invites: await listAccountWorkspaceInvites(env.DB, user.id) });
      }
      if (acceptInvite && method === 'POST') {
        return jsonResponse(await acceptWorkspaceInvite(env.DB, user.id, acceptInvite[1]));
      }
      return jsonResponse({ error: 'Método não permitido.' }, 405);
    }

    const context = await requireSession(request, env);
    if ('response' in context) return context.response;
    const crm = await workspaceCrmRoutes(request,env,url,context.tenant,context.canManageWorkspace);
    if (crm) return crm;
    if (!context.canManageWorkspace) {
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
    }
    const { tenant, user } = context;
    const tracking = await handleTrackingRoutes(request, env, path, tenant);
    if (tracking) return tracking;
    if (path === '/api/workspace/settings') {
      if (method === 'GET') return jsonResponse(await getWorkspaceDetails(env.DB, tenant, context.canManageBilling));
      if (method === 'PATCH') return jsonResponse(await updateWorkspace(env.DB, tenant, await request.json()));
    }
    if (path === '/api/workspace/apply-template' && method === 'POST') {
      return await applyWorkspaceTemplate(env, tenant, user.id, request);
    }
    if (path === '/api/workspace/operational' && method === 'POST') {
      return await updateOperational(request, env, tenant);
    }
    if (path === '/api/workspace/members') {
      if (method === 'GET') return jsonResponse({ members: await listWorkspaceMembers(env.DB, tenant.id) });
      if (method === 'POST') {
        const { email, role } = await request.json() as { email: string; role?: 'admin' | 'member' };
        return jsonResponse(await addWorkspaceMember(env.DB, tenant.id, user.id, email, role), 201);
      }
    }
    const revoke = /^\/api\/workspace\/members\/(\d+)$/.exec(path);
    if (revoke && method === 'DELETE') {
      return jsonResponse(await revokeWorkspaceMember(env.DB, tenant, user.id, Number(revoke[1])));
    }
    return jsonResponse({ error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    if (error instanceof WorkspaceTemplateError) return jsonResponse({ error: error.message }, 404);
    if (error instanceof WorkspaceLimitError) {
      return jsonResponse({ error: error.message, code: 'WORKSPACE_LIMIT_REACHED' }, 403);
    }
    const message = error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
    return jsonResponse({ error: message }, message === 'Convite não encontrado.' ? 404 : 400);
  }
}
