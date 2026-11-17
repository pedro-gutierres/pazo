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
  const kind = data.businessKind === "clinic" ? "clinic" : "solo";
  const sector = data.businessSector === "aesthetics" ? "aesthetics" : data.businessSector === "both" ? "both" : "dentistry";

  const dentistry = ["Limpeza e Profilaxia", "Clareamento Dental", "Avaliação de Implante"];
  const aesthetics = ["Toxina Botulínica (Botox)", "Preenchimento Labial", "Bioestimulador de Colágeno"];
  const items = [
    ...(sector !== "aesthetics" ? dentistry.map((p) => ({ name: p, category: "odonto" })) : []),
    ...(sector !== "dentistry" ? aesthetics.map((p) => ({ name: p, category: "estetica" })) : []),
  ];

  const config = JSON.stringify({
    clinic_name: name,
    doctor_name: user.name,
    hours: "Segunda a Sexta, das 08:00 às 18:00",
    initial_consultation: { duration: "30 min", price: "A confirmar na clínica", details: "Avaliação inicial completa" },
    procedures: items.map((p) => p.name),
    procedure_items: items.map((p) => ({ ...p, checked: true, duration: "45 min" })),
  });

  await db.batch([
    db.prepare(`
      INSERT INTO tenants (
        id, slug, name, phone_number_id, contact_email, admin_phone, responsible_name,
        bot_config, active, commercial_status, business_kind, business_sector, uses_external_schedule,
        trial_ends_at, trial_messages_used, trial_messages_limit, billing_cycle,
        training_reviewed_at, schedule_mode, agenda_ready_at, business_sectors, plan_tier,
        owner_user_id, created_at
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5, NULL, ?6,
        ?7, 1, 'preparing', ?8, ?9, 0,
        NULL, 0, 100, NULL,
        ?10, 'pazo', ?10, ?11, 'free',
        ?12, ?10
      )
    `).bind(
      id,
      slug,
      name,
      `unconfigured:${id}`,
      user.email,
      user.name,
      config,
      kind,
      sector === "both" ? "dentistry" : sector,
      now,
      sector,
      userId
    ),
    db.prepare(
      "INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?1, ?2, 'owner', ?3)"
    ).bind(id, userId, now),
    db.prepare(`
      INSERT INTO professionals (tenant_id, name, specialty, working_days, start_hour, end_hour, break_start, break_end, procedures_json, color, active)
      VALUES (?1, ?2, ?3, '[1,2,3,4,5]', '08:00', '18:00', '12:00', '13:00', '[]', '#10b981', 1)
    `).bind(
      id,
      user.name,
      sector === "both" ? "Odontologia e Estética" : sector === "dentistry" ? "Odontologia Geral" : "Estética Avançada"
    ),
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
): Promise<{ workspace: Tenant & { is_owner: boolean; owner_name?: string; owner_email?: string }; members: WorkspaceMemberItem[] }> {
  const ws = await resolveWorkspace(db, workspaceIdOrSlug);
  if (!ws) throw new Error("Workspace não encontrado.");

  const isOwner = await isWorkspaceOwner(db, ws.id, userId);
  const owner = ws.owner_user_id ? await getUserById(db, ws.owner_user_id) : null;

  const members = await listWorkspaceMembers(db, ws.id, userId);

  return {
    workspace: {
      ...ws,
      is_owner: isOwner,
      owner_name: owner?.name,
      owner_email: owner?.email,
    },
    members,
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

  const isOwner = await isWorkspaceOwner(db, ws.id, userId);
  if (!isOwner) throw new Error("Apenas o criador pode alterar as configurações do workspace.");

  const name = (data.name || "").trim();
  if (name.length < 2 || name.length > 120) {
    throw new Error("O nome do workspace deve ter entre 2 e 120 caracteres.");
  }

  await db.prepare("UPDATE tenants SET name = ?1 WHERE id = ?2").bind(name, ws.id).run();
  return { success: true };
}

export async function listWorkspaceMembers(
  db: D1Database,
  workspaceId: string,
  userId: number
): Promise<WorkspaceMemberItem[]> {
  const ws = await resolveWorkspace(db, workspaceId);
  if (!ws) throw new Error("Workspace não encontrado.");

  const isOwner = await isWorkspaceOwner(db, ws.id, userId);
  if (!isOwner) throw new Error("Apenas o criador pode visualizar os membros deste workspace.");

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

  const isOwner = await isWorkspaceOwner(db, ws.id, userId);
  if (!isOwner) throw new Error("Apenas o criador pode liberar acesso a este workspace.");

  const cleanEmail = (email || "").trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("Informe um e-mail válido.");
  }

  const existingUser = await getUserByEmail(db, cleanEmail);
  if (existingUser) {
    const existingMember = await db.prepare(
      "SELECT id FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2"
    ).bind(ws.id, existingUser.id).first();

    if (existingMember) {
      throw new Error("Este usuário já possui acesso a este workspace.");
    }

    const now = new Date().toISOString();
    const result = await db.prepare(
      "INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?1, ?2, ?3, ?4)"
    ).bind(ws.id, existingUser.id, role, now).run();

    return {
      success: true,
      message: "Acesso liberado com sucesso para " + existingUser.name + ".",
      member: {
        id: result.meta.last_row_id,
        user_id: existingUser.id,
        name: existingUser.name,
        email: existingUser.email,
        role,
        created_at: now,
      },
    };
  }

  // Se o usuário ainda não tem conta, cria/atualiza convite pendente
  const inviteId = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO workspace_invites (id, workspace_id, email, role, invited_by_user_id, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT(workspace_id, email) DO UPDATE SET role = excluded.role, created_at = excluded.created_at
  `).bind(inviteId, ws.id, cleanEmail, role, userId, now).run();

  return {
    success: true,
    message: `Convite registrado para ${cleanEmail}. O acesso será liberado assim que o usuário criar a conta com este e-mail.`,
  };
}

export async function revokeWorkspaceMember(
  db: D1Database,
  workspaceId: string,
  userId: number,
  targetUserId: number
): Promise<{ success: boolean; message: string }> {
  const ws = await resolveWorkspace(db, workspaceId);
  if (!ws) throw new Error("Workspace não encontrado.");

  const isOwner = await isWorkspaceOwner(db, ws.id, userId);
  if (!isOwner) throw new Error("Apenas o criador pode revogar acessos deste workspace.");

  if (targetUserId === ws.owner_user_id) {
    throw new Error("Não é possível revogar o acesso do próprio criador do workspace.");
  }

  if (targetUserId === userId) {
    throw new Error("Você não pode revogar seu próprio acesso de criador.");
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

  // GET /api/workspace/settings: Dados do workspace (exclusivo para criador)
  if (url.pathname === "/api/workspace/settings" && request.method === "GET") {
    try {
      const ws = await resolveWorkspace(env.DB, workspaceIdentifier);
      if (!ws) return jsonResponse({ error: "Workspace não encontrado." }, 404);
      const isOwner = await isWorkspaceOwner(env.DB, ws.id, session.userId);
      if (!isOwner) {
        return jsonResponse({ error: "Acesso exclusivo ao criador deste workspace." }, 403);
      }
      const details = await getWorkspaceDetails(env.DB, ws.id, session.userId);
      return jsonResponse(details);
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas o criador") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao buscar dados do workspace." }, status);
    }
  }

  // PATCH /api/workspace/settings: Editar workspace (exclusivo para criador)
  if (url.pathname === "/api/workspace/settings" && request.method === "PATCH") {
    try {
      const ws = await resolveWorkspace(env.DB, workspaceIdentifier);
      if (!ws) return jsonResponse({ error: "Workspace não encontrado." }, 404);
      const isOwner = await isWorkspaceOwner(env.DB, ws.id, session.userId);
      if (!isOwner) {
        return jsonResponse({ error: "Acesso exclusivo ao criador deste workspace." }, 403);
      }
      const body = (await request.json()) as { name: string };
      const res = await updateWorkspace(env.DB, ws.id, session.userId, body);
      return jsonResponse(res);
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas o criador") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao atualizar workspace." }, status);
    }
  }

  // GET /api/workspace/members: Listar membros (exclusivo para criador)
  if (url.pathname === "/api/workspace/members" && request.method === "GET") {
    try {
      const ws = await resolveWorkspace(env.DB, workspaceIdentifier);
      if (!ws) return jsonResponse({ error: "Workspace não encontrado." }, 404);
      const isOwner = await isWorkspaceOwner(env.DB, ws.id, session.userId);
      if (!isOwner) {
        return jsonResponse({ error: "Acesso exclusivo ao criador deste workspace." }, 403);
      }
      const members = await listWorkspaceMembers(env.DB, ws.id, session.userId);
      return jsonResponse({ members });
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas o criador") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao listar membros." }, status);
    }
  }

  // POST /api/workspace/members: Liberar acesso para usuário por e-mail (exclusivo para criador)
  if (url.pathname === "/api/workspace/members" && request.method === "POST") {
    try {
      const body = (await request.json()) as { email: string; role?: "admin" | "member" };
      const res = await addWorkspaceMember(env.DB, workspaceIdentifier, session.userId, body.email, body.role);
      return jsonResponse(res, 201);
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas o criador") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao liberar acesso." }, status);
    }
  }

  // DELETE /api/workspace/members/:targetUserId: Revogar acesso (exclusivo para criador)
  if (url.pathname.startsWith("/api/workspace/members/") && request.method === "DELETE") {
    try {
      const targetUserIdStr = url.pathname.slice("/api/workspace/members/".length);
      const targetUserId = parseInt(targetUserIdStr, 10);
      if (!targetUserId) return jsonResponse({ error: "ID de usuário inválido." }, 400);
      const res = await revokeWorkspaceMember(env.DB, workspaceIdentifier, session.userId, targetUserId);
      return jsonResponse(res);
    } catch (e: any) {
      const status = e.message && e.message.includes("Apenas o criador") ? 403 : 400;
      return jsonResponse({ error: e.message || "Erro ao revogar acesso." }, status);
    }
  }

  return jsonResponse({ error: "Rota não encontrada." }, 404);
}
