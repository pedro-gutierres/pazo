// Módulo de Gerenciamento de Workspaces e Membros Multi-Tenant
import type { Tenant, WorkspaceMemberItem, WorkspaceSummary } from "./types";
import { generateWorkspaceSlug } from "./slug";
import { getTenantById, getUserByEmail, getUserById } from "./db";

export async function resolveWorkspace(db: D1Database, identifier: string): Promise<Tenant | null> {
  if (!identifier) return null;
  // Busca por slug ou por ID interno
  let workspace = await db.prepare("SELECT * FROM tenants WHERE slug = ?1").bind(identifier.toLowerCase()).first<Tenant>();
  if (!workspace) {
    workspace = await db.prepare("SELECT * FROM tenants WHERE id = ?1").bind(identifier).first<Tenant>();
  }
  return workspace;
}

export async function getMemberRole(db: D1Database, workspaceId: string, userId: number): Promise<string | null> {
  const row = await db.prepare(
    "SELECT role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2"
  ).bind(workspaceId, userId).first<{ role: string }>();
  return row ? row.role : null;
}

export async function isWorkspaceOwner(db: D1Database, workspaceId: string, userId: number): Promise<boolean> {
  const workspace = await getTenantById(db, workspaceId);
  if (!workspace) return false;
  if (workspace.owner_user_id === userId) return true;
  const role = await getMemberRole(db, workspaceId, userId);
  return role === "owner";
}

export async function isWorkspaceAdmin(db: D1Database, workspaceId: string, userId: number): Promise<boolean> {
  if (await isWorkspaceOwner(db, workspaceId, userId)) return true;
  return (await getMemberRole(db, workspaceId, userId)) === "admin";
}

export async function listUserWorkspaces(db: D1Database, userId: number): Promise<WorkspaceSummary[]> {
  const query = `
    SELECT
      t.id,
      t.slug,
      t.name,
      t.owner_user_id,
      t.phone_number_id,
      t.wa_display_phone,
      t.created_at,
      wm.role,
      u.name AS owner_name,
      u.email AS owner_email
    FROM workspace_members wm
    JOIN tenants t ON t.id = wm.workspace_id
    LEFT JOIN users u ON u.id = t.owner_user_id
    WHERE wm.user_id = ?1 AND t.active = 1
    ORDER BY (wm.role = 'owner') DESC, t.created_at DESC
  `;
  const { results } = await db.prepare(query).bind(userId).all<{
    id: string;
    slug: string | null;
    name: string;
    owner_user_id: number | null;
    phone_number_id: string;
    wa_display_phone: string | null;
    created_at: string;
    role: string;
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
      role: r.role,
      owner_name: r.owner_name ?? undefined,
      owner_email: r.owner_email ?? undefined,
      wa_configured: isConfigured,
      display_phone: r.wa_display_phone || null,
      created_at: r.created_at,
    };
  });
}

export async function createWorkspace(
  db: D1Database,
  userId: number,
  data: { name: string; businessKind?: string; businessSector?: string }
): Promise<{ success: boolean; workspace: WorkspaceSummary }> {
  const name = (data.name || "").trim();
  if (name.length < 2 || name.length > 120) {
    throw new Error("O nome do workspace deve ter entre 2 e 120 caracteres.");
  }

  const user = await getUserById(db, userId);
  if (!user) throw new Error("Usuário não encontrado.");

  const slug = generateWorkspaceSlug();
  const id = `ws-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  if (data.businessKind && !["solo", "clinic"].includes(data.businessKind)) throw new Error("Tipo de negócio inválido.");
  if (data.businessSector && !["dentistry", "aesthetics", "both"].includes(data.businessSector)) throw new Error("Ramo inválido.");
  const kind = data.businessKind || null;
  const sector = data.businessSector || null;

  const config = JSON.stringify({ clinic_name: name });

  await db.batch([
    db.prepare(`
      INSERT INTO tenants (
        id, slug, name, phone_number_id, contact_email, admin_phone, responsible_name,
        bot_config, active, commercial_status, business_kind, business_sector, uses_external_schedule,
        trial_ends_at, trial_messages_used, trial_messages_limit, billing_cycle,
        training_reviewed_at, schedule_mode, agenda_ready_at, business_sectors, plan_tier,
        owner_user_id, created_at
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5, NULL, NULL,
        ?6, 1, 'preparing', ?7, ?8, 0,
        NULL, 0, 100, NULL,
        NULL, 'pazo', NULL, ?9, 'free',
        ?10, ?11
      )
    `).bind(
      id,
      slug,
      name,
      `unconfigured:${id}`,
      user.email,
      config,
      kind,
      sector === "both" ? "dentistry" : sector,
      sector,
      userId,
      now
    ),
    db.prepare(
      "INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?1, ?2, 'owner', ?3)"
    ).bind(id, userId, now),
  ]);

  return {
    success: true,
    workspace: {
      id,
      slug,
      name,
      is_owner: true,
      role: "owner",
      owner_name: user.name,
      owner_email: user.email,
      wa_configured: false,
      display_phone: null,
      created_at: now,
    },
  };
}

export async function getWorkspaceDetails(
  db: D1Database,
  workspaceIdOrSlug: string,
  userId: number
): Promise<{ workspace: Tenant & { is_owner: boolean; owner_name?: string; owner_email?: string }; members: WorkspaceMemberItem[]; invites: Array<{ id: string; email: string; role: string; created_at: string }> }> {
  const ws = await resolveWorkspace(db, workspaceIdOrSlug);
  if (!ws) throw new Error("Workspace não encontrado.");

  const isOwner = await isWorkspaceOwner(db, ws.id, userId);
  const owner = ws.owner_user_id ? await getUserById(db, ws.owner_user_id) : null;

  const members = await listWorkspaceMembers(db, ws.id, userId);
  const { results: invites } = await db.prepare(`
    SELECT id, email, role, created_at FROM workspace_invites
    WHERE workspace_id = ?1 ORDER BY created_at DESC
  `).bind(ws.id).all<{ id: string; email: string; role: string; created_at: string }>();

  return {
    workspace: {
      ...ws,
      is_owner: isOwner,
      owner_name: owner?.name,
      owner_email: owner?.email,
    },
    members,
    invites,
  };
}

export async function updateWorkspace(
  db: D1Database,
  workspaceIdOrSlug: string,
  userId: number,
  data: { name: string }
): Promise<{ success: boolean }> {
  const ws = await resolveWorkspace(db, workspaceIdOrSlug);
  if (!ws) throw new Error("Workspace não encontrado.");

  if (!await isWorkspaceAdmin(db, ws.id, userId)) throw new Error("Apenas um adm pode alterar as configurações do negócio.");

  const name = (data.name || "").trim();
  if (name.length < 2 || name.length > 120) {
    throw new Error("O nome do workspace deve ter entre 2 e 120 caracteres.");
  }

  await db.prepare(`UPDATE tenants SET name=?1,
    bot_config=json_set(CASE WHEN json_valid(bot_config) THEN bot_config ELSE '{}' END,'$.clinic_name',?1)
    WHERE id=?2`).bind(name,ws.id).run();
  return { success: true };
}

export async function listWorkspaceMembers(
  db: D1Database,
  workspaceId: string,
  userId: number
): Promise<WorkspaceMemberItem[]> {
  const ws = await resolveWorkspace(db, workspaceId);
  if (!ws) throw new Error("Workspace não encontrado.");

  if (!await isWorkspaceAdmin(db, ws.id, userId)) throw new Error("Apenas um adm pode visualizar os acessos deste negócio.");

  const query = `
    SELECT wm.id, wm.user_id, u.name, u.email, wm.role, wm.created_at
    FROM workspace_members wm
    JOIN users u ON u.id = wm.user_id
    WHERE wm.workspace_id = ?1
    ORDER BY (wm.role = 'owner') DESC, wm.created_at ASC
  `;
  const { results } = await db.prepare(query).bind(ws.id).all<{
    id: number;
    user_id: number;
    name: string;
    email: string;
    role: "owner" | "admin" | "member";
    created_at: string;
  }>();

  return results;
}

export async function addWorkspaceMember(
  db: D1Database,
  workspaceId: string,
  userId: number,
  email: string,
  role: "admin" | "member" = "member"
): Promise<{ success: boolean; message: string; member?: WorkspaceMemberItem }> {
  const ws = await resolveWorkspace(db, workspaceId);
  if (!ws) throw new Error("Workspace não encontrado.");

  if (!await isWorkspaceAdmin(db, ws.id, userId)) throw new Error("Apenas um adm pode enviar convites deste negócio.");

  const cleanEmail = (email || "").trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("Informe um e-mail válido.");
  }
  if (role !== "admin" && role !== "member") throw new Error("Permissão inválida.");

  const existingUser = await getUserByEmail(db, cleanEmail);
  if (existingUser) {
    const existingMember = await db.prepare(
      "SELECT id FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2"
    ).bind(ws.id, existingUser.id).first();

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
  `).bind(inviteId, ws.id, cleanEmail, role, userId, now).run();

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

export async function revokeWorkspaceMember(
  db: D1Database,
  workspaceId: string,
  userId: number,
  targetUserId: number
): Promise<{ success: boolean; message: string }> {
  const ws = await resolveWorkspace(db, workspaceId);
  if (!ws) throw new Error("Workspace não encontrado.");

  if (!await isWorkspaceAdmin(db, ws.id, userId)) throw new Error("Apenas um adm pode revogar acessos deste negócio.");

  if (targetUserId === ws.owner_user_id) {
    throw new Error("Não é possível revogar o acesso do próprio criador do workspace.");
  }

  if (targetUserId === userId) {
    throw new Error("Você não pode revogar seu próprio acesso.");
  }

  await db.prepare(
    "DELETE FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2"
  ).bind(ws.id, targetUserId).run();

  return { success: true, message: "Acesso revogado com sucesso." };
}

export async function handleWorkspaceRoutes(
  request: Request,
  env: import("./types").Env,
  url: URL,
  _isSecure: boolean
): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/workspaces") && !url.pathname.startsWith("/api/workspace/")) {
    return null;
  }
  const session = await (await import("./auth")).getSessionFromRequest(request, env.AUTH_SECRET);
  if (!session) return (await import("./http")).jsonResponse({ error: "Não autenticado." }, 401);

  const { jsonResponse } = await import("./http");

  // GET /api/workspaces: Lista todos os workspaces acessíveis pelo usuário
  if (url.pathname === "/api/workspaces" && request.method === "GET") {
    const list = await listUserWorkspaces(env.DB, session.userId);
    return jsonResponse({ workspaces: list, userSlug: session.userSlug });
  }

  // POST /api/workspaces: Cria novo workspace
  if (url.pathname === "/api/workspaces" && request.method === "POST") {
    try {
      const body = (await request.json()) as { name: string; businessKind?: string; businessSector?: string };
      const res = await createWorkspace(env.DB, session.userId, body);
      return jsonResponse(res, 201);
    } catch (e: any) {
      return jsonResponse({ error: e.message || "Erro ao criar workspace." }, 400);
    }
  }

  // Convites da conta não dependem de um negócio selecionado.
  if (url.pathname === "/api/workspace/invites" && request.method === "GET") {
    const invites = await listAccountWorkspaceInvites(env.DB, session.userId);
    return jsonResponse({ invites });
  }
  const acceptInviteMatch = url.pathname.match(/^\/api\/workspace\/invites\/([^/]+)\/accept$/);
  if (acceptInviteMatch && request.method === "POST") {
    try {
      return jsonResponse(await acceptWorkspaceInvite(env.DB, session.userId, acceptInviteMatch[1]));
    } catch (e: any) {
      return jsonResponse({ error: e.message || "Erro ao aceitar convite." }, e.message === "Convite não encontrado." ? 404 : 400);
    }
  }

  // Identificar workspace ativo a partir de query, header ou sessão
  const workspaceIdentifier =
    url.searchParams.get("w") ||
    url.searchParams.get("workspace") ||
    request.headers.get("X-Workspace-Id") ||
    request.headers.get("X-Workspace-Slug") ||
    session.activeWorkspaceSlug ||
    session.tenantId;

  if (!workspaceIdentifier) {
    return jsonResponse({ error: "Workspace não especificado." }, 400);
  }

  // GET /api/workspace/settings: Dados do negócio para administradores
  if (url.pathname === "/api/workspace/settings" && request.method === "GET") {
    try {
      const ws = await resolveWorkspace(env.DB, workspaceIdentifier);
      if (!ws) return jsonResponse({ error: "Workspace não encontrado." }, 404);
      const isAdmin = await isWorkspaceAdmin(env.DB, ws.id, session.userId);
      if (!isAdmin) {
        return jsonResponse({ error: "Acesso exclusivo a administradores deste negócio." }, 403);
      }
      const details = await getWorkspaceDetails(env.DB, ws.id, session.userId);
      return jsonResponse(details);
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas um adm") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao buscar dados do workspace." }, status);
    }
  }

  // PATCH /api/workspace/settings: Editar negócio (administradores)
  if (url.pathname === "/api/workspace/settings" && request.method === "PATCH") {
    try {
      const ws = await resolveWorkspace(env.DB, workspaceIdentifier);
      if (!ws) return jsonResponse({ error: "Workspace não encontrado." }, 404);
      const isAdmin = await isWorkspaceAdmin(env.DB, ws.id, session.userId);
      if (!isAdmin) {
        return jsonResponse({ error: "Acesso exclusivo a administradores deste negócio." }, 403);
      }
      const body = (await request.json()) as { name: string };
      const res = await updateWorkspace(env.DB, ws.id, session.userId, body);
      return jsonResponse(res);
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas um adm") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao atualizar workspace." }, status);
    }
  }

  // GET /api/workspace/members: Listar membros (administradores)
  if (url.pathname === "/api/workspace/members" && request.method === "GET") {
    try {
      const ws = await resolveWorkspace(env.DB, workspaceIdentifier);
      if (!ws) return jsonResponse({ error: "Workspace não encontrado." }, 404);
      const isAdmin = await isWorkspaceAdmin(env.DB, ws.id, session.userId);
      if (!isAdmin) {
        return jsonResponse({ error: "Acesso exclusivo a administradores deste negócio." }, 403);
      }
      const members = await listWorkspaceMembers(env.DB, ws.id, session.userId);
      return jsonResponse({ members });
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas um adm") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao listar membros." }, status);
    }
  }

  // POST /api/workspace/members: Enviar convite por e-mail (administradores)
  if (url.pathname === "/api/workspace/members" && request.method === "POST") {
    try {
      const body = (await request.json()) as { email: string; role?: "admin" | "member" };
      const res = await addWorkspaceMember(env.DB, workspaceIdentifier, session.userId, body.email, body.role);
      return jsonResponse(res, 201);
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas um adm") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao liberar acesso." }, status);
    }
  }

  // DELETE /api/workspace/members/:targetUserId: Revogar acesso (administradores)
  if (url.pathname.startsWith("/api/workspace/members/") && request.method === "DELETE") {
    try {
      const targetUserIdStr = url.pathname.slice("/api/workspace/members/".length);
      const targetUserId = parseInt(targetUserIdStr, 10);
      if (!targetUserId) return jsonResponse({ error: "ID de usuário inválido." }, 400);
      const res = await revokeWorkspaceMember(env.DB, workspaceIdentifier, session.userId, targetUserId);
      return jsonResponse(res);
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas um adm") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao revogar acesso." }, status);
    }
  }

  return jsonResponse({ error: "Rota não encontrada." }, 404);
}
