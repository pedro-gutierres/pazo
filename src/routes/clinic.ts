import type { Env } from "../types";
import { jsonResponse } from "../http";
import { hashPassword, verifyPassword, makeLogoutCookie } from "../auth";
import { isWorkspaceOwner } from "../workspace";
import {
  countActiveClinicAdmins,
  createClinicUser,
  deleteClinicUser,
  getClinicUserById,
  getTenantById,
  getUserById,
  listClinicUsers,
  updateClinicProfile,
  updateClinicUser,
  updateOwnPassword,
} from "../db";
import { requireActiveClinicUser, serializeClinicSummary, buildClinicWhatsAppStatus } from "./clinic-common";

export async function handleClinicRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean
): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/clinic/")) {
    return null;
  }

  // 1) DADOS CADASTRAIS & PERFIL DA CLÍNICA
  if (url.pathname === "/api/clinic/profile") {
    if (request.method === "GET") {
      const check = await requireActiveClinicUser(request, env, false, isSecure);
      if ("response" in check) return check.response;
      const { dbUser, canManageClinic } = check.auth;

      const tenant = await getTenantById(env.DB, dbUser.tenant_id);
      if (!tenant) {
        return jsonResponse({ error: "Clínica não encontrada." }, 404);
      }

      const isOwner = await isWorkspaceOwner(env.DB, tenant.id, dbUser.id);

      return jsonResponse({
        clinic: serializeClinicSummary(tenant),
        whatsapp: buildClinicWhatsAppStatus(tenant, env, url.origin),
        canManageClinic,
        isOwner,
        workspaceSlug: tenant.slug || tenant.id,
        userSlug: dbUser.slug || undefined,
      });
    }

    if (request.method === "PATCH") {
      const check = await requireActiveClinicUser(request, env, true, isSecure);
      if ("response" in check) return check.response;
      const { dbUser } = check.auth;

      try {
        const body = (await request.json()) as {
          name?: string;
          legal_name?: string | null;
          cnpj?: string | null;
          admin_phone?: string | null;
          responsible_name?: string | null;
          contact_email?: string | null;
        };

        if (typeof body.name === "string") {
          const cleanName = body.name.trim();
          if (!cleanName) {
            return jsonResponse({ error: "O nome da clínica não pode ficar vazio." }, 400);
          }
          if (cleanName.length > 120) {
            return jsonResponse({ error: "Nome da clínica muito longo (máx. 120 caracteres)." }, 400);
          }
        }

        if (typeof body.contact_email === "string" && body.contact_email.trim()) {
          const em = body.contact_email.trim();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
            return jsonResponse({ error: "E-mail administrativo inválido." }, 400);
          }
        }

        const updated = await updateClinicProfile(env.DB, dbUser.tenant_id, {
          name: body.name,
          legalName: body.legal_name,
          cnpj: body.cnpj,
          adminPhone: body.admin_phone,
          responsibleName: body.responsible_name,
          contactEmail: body.contact_email,
        });

        if (!updated) {
          return jsonResponse({ error: "Clínica não encontrada ou sem alterações." }, 404);
        }

        const tenant = await getTenantById(env.DB, dbUser.tenant_id);
        return jsonResponse({
          success: true,
          clinic: tenant ? serializeClinicSummary(tenant) : null,
        });
      } catch (err) {
        console.error("Erro em PATCH /api/clinic/profile:", String(err));
        return jsonResponse({ error: "Erro ao atualizar dados cadastrais da clínica." }, 500);
      }
    }

    return jsonResponse({ error: "Método não permitido" }, 405);
  }

  if (url.pathname === "/api/clinic/email" && request.method === "PATCH") {
    const check = await requireActiveClinicUser(request, env, true, isSecure);
    if ("response" in check) return check.response;
    try {
      const body = await request.json() as { email?: unknown };
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return jsonResponse({ error: "Informe um e-mail válido." }, 400);
      await env.DB.prepare("UPDATE users SET email = ?1 WHERE id = ?2 AND tenant_id = ?3")
        .bind(email, check.auth.dbUser.id, check.auth.dbUser.tenant_id).run();
      return jsonResponse({ success: true, email });
    } catch (err) {
      if (String(err).includes("UNIQUE")) return jsonResponse({ error: "Este e-mail já está cadastrado." }, 409);
      return jsonResponse({ error: "Não foi possível atualizar o e-mail." }, 500);
    }
  }

  // 2) ALTERAR PRÓPRIA SENHA (PBKDF2)
  if (url.pathname === "/api/clinic/password" && request.method === "POST") {
    const check = await requireActiveClinicUser(request, env, false, isSecure);
    if ("response" in check) return check.response;
    const { dbUser } = check.auth;

    try {
      const body = (await request.json()) as {
        currentPassword?: string;
        newPassword?: string;
      };
      const currentPassword = body.currentPassword ?? "";
      const newPassword = body.newPassword ?? "";

      if (!currentPassword || !newPassword) {
        return jsonResponse({ error: "Informe a senha atual e a nova senha." }, 400);
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        return jsonResponse({ error: "A nova senha deve ter entre 6 e 128 caracteres." }, 400);
      }

      const validCurrent = await verifyPassword(currentPassword, dbUser.password_hash);
      if (!validCurrent) {
        return jsonResponse({ error: "Senha atual incorreta." }, 400);
      }

      const newHash = await hashPassword(newPassword);
      const ok = await updateOwnPassword(env.DB, dbUser.tenant_id, dbUser.id, newHash);
      if (!ok) {
        return jsonResponse({ error: "Não foi possível atualizar a senha." }, 500);
      }

      return jsonResponse({ success: true });
    } catch (err) {
      console.error("Erro em POST /api/clinic/password:", String(err));
      return jsonResponse({ error: "Erro ao alterar senha." }, 500);
    }
  }

  // 3) GESTÃO DE USUÁRIOS DA CLÍNICA (ESTRITO AO session.tenantId)
  if (url.pathname === "/api/clinic/users") {
    if (request.method === "GET") {
      const check = await requireActiveClinicUser(request, env, false, isSecure);
      if ("response" in check) return check.response;
      const { dbUser, canManageClinic } = check.auth;

      const users = await listClinicUsers(env.DB, dbUser.tenant_id);
      return jsonResponse({ users, currentUserId: dbUser.id, canManageClinic });
    }

    if (request.method === "POST") {
      const check = await requireActiveClinicUser(request, env, true, isSecure);
      if ("response" in check) return check.response;
      const { dbUser } = check.auth;

      try {
        const body = (await request.json()) as {
          name?: string;
          email?: string;
          password?: string;
          role?: string;
        };

        const name = body.name?.trim() || "";
        const email = body.email?.trim().toLowerCase() || "";
        const password = body.password || "";
        if (body.role && body.role !== "staff") return jsonResponse({ error: "Novos integrantes devem ser atendentes." }, 403);
        const role = "staff" as const;

        if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return jsonResponse({ error: "Nome e e-mail válido são obrigatórios." }, 400);
        }
        if (password.length < 6 || password.length > 128) {
          return jsonResponse({ error: "A senha deve ter entre 6 e 128 caracteres." }, 400);
        }

        const id = await createClinicUser(env.DB, {
          tenantId: dbUser.tenant_id,
          name,
          email,
          passwordHash: await hashPassword(password),
          role,
        });

        return jsonResponse({ success: true, id });
      } catch (err) {
        const msg = String(err);
        if (msg.includes("UNIQUE")) {
          return jsonResponse({ error: "Já existe um usuário cadastrado com este e-mail." }, 409);
        }
        console.error("Erro em POST /api/clinic/users:", msg);
        return jsonResponse({ error: "Erro ao criar usuário da clínica." }, 500);
      }
    }

    if (request.method === "PATCH") {
      const check = await requireActiveClinicUser(request, env, true, isSecure);
      if ("response" in check) return check.response;
      const { dbUser } = check.auth;

      try {
        const body = (await request.json()) as {
          id?: number;
          name?: string;
          role?: string;
          active?: boolean;
          newPassword?: string;
        };

        const targetId = Number(body.id);
        if (!Number.isInteger(targetId) || targetId <= 0) {
          return jsonResponse({ error: "id de usuário inválido." }, 400);
        }

        const target = await getClinicUserById(env.DB, dbUser.tenant_id, targetId);
        if (!target) {
          return jsonResponse({ error: "Usuário não encontrado nesta clínica." }, 404);
        }
        if (target.role === "superadmin") {
          return jsonResponse({ error: "Conta Super Admin não pode ser modificada aqui." }, 403);
        }

        if (body.role && body.role !== target.role) return jsonResponse({ error: "Não é possível alterar o cargo." }, 403);
        const nextRole: "admin" | "staff" | undefined =
          body.role === "admin" ? "admin" : body.role === "staff" ? "staff" : undefined;

        if (target.id === dbUser.id && body.active === false) {
          return jsonResponse({ error: "Você não pode pausar sua própria conta." }, 400);
        }
        if (target.id === dbUser.id && nextRole === "staff" && target.role === "admin") {
          return jsonResponse({ error: "Você não pode remover seu próprio cargo de administrador." }, 400);
        }

        const willDeactivateAdmin =
          target.role === "admin" &&
          target.active === 1 &&
          (body.active === false || nextRole === "staff");

        if (willDeactivateAdmin) {
          const activeAdmins = await countActiveClinicAdmins(env.DB, dbUser.tenant_id);
          if (activeAdmins <= 1) {
            return jsonResponse({ error: "A clínica precisa manter pelo menos 1 administrador ativo." }, 400);
          }
        }

        let passwordHash: string | undefined;
        if (typeof body.newPassword === "string" && body.newPassword.length > 0) {
          if (body.newPassword.length < 6 || body.newPassword.length > 128) {
            return jsonResponse({ error: "A nova senha deve ter entre 6 e 128 caracteres." }, 400);
          }
          passwordHash = await hashPassword(body.newPassword);
        }

        if (typeof body.name === "string" && !body.name.trim()) {
          return jsonResponse({ error: "O nome do usuário não pode ficar vazio." }, 400);
        }

        const ok = await updateClinicUser(env.DB, dbUser.tenant_id, targetId, {
          name: body.name,
          role: nextRole,
          active: typeof body.active === "boolean" ? body.active : undefined,
          passwordHash,
        });

        if (!ok) {
          return jsonResponse({ error: "Nenhuma alteração aplicada." }, 400);
        }

        return jsonResponse({ success: true });
      } catch (err) {
        console.error("Erro em PATCH /api/clinic/users:", String(err));
        return jsonResponse({ error: "Erro ao atualizar usuário." }, 500);
      }
    }

    if (request.method === "DELETE") {
      const check = await requireActiveClinicUser(request, env, true, isSecure);
      if ("response" in check) return check.response;
      const { dbUser } = check.auth;

      try {
        const body = (await request.json().catch(() => ({}))) as { id?: number };
        const targetId = Number(body.id || url.searchParams.get("id") || 0);
        if (!Number.isInteger(targetId) || targetId <= 0) {
          return jsonResponse({ error: "id de usuário inválido." }, 400);
        }

        const target = await getClinicUserById(env.DB, dbUser.tenant_id, targetId);
        if (!target) {
          return jsonResponse({ error: "Usuário não encontrado nesta clínica." }, 404);
        }
        if (target.role === "superadmin") {
          return jsonResponse({ error: "Conta Super Admin não pode ser removida." }, 403);
        }
        if (target.id === dbUser.id) {
          return jsonResponse({ error: "Você não pode remover sua própria conta." }, 400);
        }

        if (target.role === "admin" && target.active === 1) {
          const activeAdmins = await countActiveClinicAdmins(env.DB, dbUser.tenant_id);
          if (activeAdmins <= 1) {
            return jsonResponse({ error: "Não é possível remover o último administrador ativo da clínica." }, 400);
          }
        }

        await deleteClinicUser(env.DB, dbUser.tenant_id, targetId);
        return jsonResponse({ success: true });
      } catch (err) {
        console.error("Erro em DELETE /api/clinic/users:", String(err));
        return jsonResponse({ error: "Erro ao remover usuário." }, 500);
      }
    }

    return jsonResponse({ error: "Método não permitido" }, 405);
  }

  return null;
}
