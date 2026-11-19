import type { Env } from './types';
import { getSessionFromRequest, isSuperAdminAuthorized, type SessionUser } from './auth';
import { getUserById } from './db';
import { htmlResponse, jsonResponse } from './http';

export async function requireSession(request: Request, env: Env): Promise<{ session: SessionUser & { tenantId: string } } | { response: Response }> {
  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  if (!session) {
    return { response: jsonResponse({ error: "Não autenticado" }, 401) };
  }
  const dbUser = await getUserById(env.DB, session.userId);
  if (!dbUser || dbUser.active === 0) {
    return { response: jsonResponse({ error: "Sessão encerrada ou usuário pausado." }, 401) };
  }
  const effectiveTenantId = session.tenantId || dbUser.tenant_id;
  if (!effectiveTenantId) {
    return { response: jsonResponse({ error: "Nenhum workspace selecionado." }, 400) };
  }
  return { session: { ...session, tenantId: effectiveTenantId } };
}

export async function requireSuperAdmin(
  request: Request,
  env: Env,
  isHtml = false
): Promise<{ session: SessionUser } | { response: Response }> {
  const url = new URL(request.url);
  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  if (!session) {
    return {
      response: isHtml
        ? Response.redirect(`${url.origin}/login`, 302)
        : jsonResponse({ error: "Não autenticado" }, 401),
    };
  }

  const dbUser = await getUserById(env.DB, session.userId);
  if (!dbUser || dbUser.active === 0 || !isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
    if (isHtml) {
      return {
        response: htmlResponse(
          `<!DOCTYPE html><html lang="pt-BR"><body style="font-family:sans-serif;background:#0b0f17;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center"><div><h2>Acesso restrito ao Super Admin</h2><p style="color:#94a3b8">Sua conta não possui permissão administrativa global.</p><a href="/home" style="color:#34d399">Voltar ao Painel</a></div></body></html>`,
          403
        ),
      };
    }
    return { response: jsonResponse({ error: "Acesso restrito ao Super Admin." }, 403) };
  }

  return { session: { ...session, email: dbUser.email, role: dbUser.role, name: dbUser.name } };
}

