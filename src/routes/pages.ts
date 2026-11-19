import { channelTab, towerPath } from '../dashboard-navigation';
import { publishedOffers } from '../plans';
import type { Env, Tenant } from '../types';
import { getUserById } from '../db';
import { getSessionFromRequest, createSessionToken, makeSessionCookie, isSuperAdminAuthorized } from '../auth';
import { SECURITY_HEADERS, htmlResponse } from '../http';
import { landingHtml } from '../views/landing';
import { LOGIN_HTML } from '../views/login';
import { REGISTER_HTML } from '../views/register';
import { inboxHtml } from '../views/inbox';
import { ADMIN_HTML } from '../views/admin';
import { checkoutHtml } from '../views/checkout';
import { authorizeWorkspace } from '../api-auth';
import { generateUserSlug } from '../slug';
import { requireSuperAdmin } from '../api-auth';

export async function handlePageRoutes(request: Request, env: Env, url: URL, isSecure: boolean): Promise<Response | null> {
    if (url.pathname === "/health") {
      return new Response("ok", { headers: SECURITY_HEADERS });
    }

    if (url.pathname === '/checkout' && request.method === 'GET') {
      const response = htmlResponse(checkoutHtml(env));
      response.headers.set('Cache-Control', 'no-store');
      response.headers.set('Referrer-Policy', 'no-referrer');
      return response;
    }

    // 1) PÁGINA INICIAL / LANDING INSTITUCIONAL
    if (url.pathname === "/") {
      return htmlResponse(landingHtml(await publishedOffers(env.DB)));
    }

    // 2) TELA DE LOGIN
    if (url.pathname === "/login") {
      const session = await getSessionFromRequest(request, env.AUTH_SECRET);
      if (session) {
        const dbUser = await getUserById(env.DB, session.userId);
        if (dbUser && dbUser.active !== 0) {
          if (isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
            return Response.redirect(`${url.origin}/admin`, 302);
          }
          let userSlug = dbUser.slug;
          if (!userSlug) {
            userSlug = generateUserSlug();
            await env.DB.prepare("UPDATE users SET slug = ?1 WHERE id = ?2").bind(userSlug, dbUser.id).run();
          }
          return Response.redirect(`${url.origin}/${userSlug}/home`, 302);
        }
      }
      return htmlResponse(LOGIN_HTML);
    }

    if (url.pathname === "/esqueci-senha" || url.pathname === "/recuperar-senha" || url.pathname === "/reset-password") {
      return Response.redirect(`${url.origin}/login${url.search ? url.search : "?action=forgot"}`, 302);
    }

    // 2.1) TELA DE AUTO-CADASTRO PÚBLICO (/cadastro)
    if (url.pathname === "/cadastro" || url.pathname === "/register") {
      const session = await getSessionFromRequest(request, env.AUTH_SECRET);
      if (session) {
        const dbUser = await getUserById(env.DB, session.userId);
        if (dbUser && dbUser.active !== 0) {
          if (isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
            return Response.redirect(`${url.origin}/admin`, 302);
          }
          let userSlug = dbUser.slug;
          if (!userSlug) {
            userSlug = generateUserSlug();
            await env.DB.prepare("UPDATE users SET slug = ?1 WHERE id = ?2").bind(userSlug, dbUser.id).run();
          }
          return Response.redirect(`${url.origin}/${userSlug}/home`, 302);
        }
      }
      return htmlResponse(REGISTER_HTML);
    }

    // 2.2) REDIRECIONAMENTO DE CONVENIÊNCIA /home
    if (url.pathname === "/home") {
      const session = await getSessionFromRequest(request, env.AUTH_SECRET);
      if (!session) {
        return Response.redirect(`${url.origin}/login`, 302);
      }
      const dbUser = await getUserById(env.DB, session.userId);
      if (!dbUser || dbUser.active === 0) {
        return Response.redirect(`${url.origin}/login`, 302);
      }
      if (isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
        return Response.redirect(`${url.origin}/admin`, 302);
      }
      let userSlug = dbUser.slug;
      if (!userSlug) {
        userSlug = generateUserSlug();
        await env.DB.prepare("UPDATE users SET slug = ?1 WHERE id = ?2").bind(userSlug, dbUser.id).run();
      }
      return Response.redirect(`${url.origin}/${userSlug}/home`, 302);
    }

    // 3) PAINEL DA CLÍNICA - REDIRECIONAMENTO DE COMPATIBILIDADE /inbox E /painel
    if (url.pathname === "/inbox" || url.pathname === "/painel") {
      const session = await getSessionFromRequest(request, env.AUTH_SECRET);
      if (!session) {
        return Response.redirect(`${url.origin}/login`, 302);
      }
      const dbUser = await getUserById(env.DB, session.userId);
      if (!dbUser || dbUser.active === 0) {
        return Response.redirect(`${url.origin}/login`, 302);
      }
      if (isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
        return Response.redirect(url.origin + "/admin", 302);
      }
      let userSlug = dbUser.slug;
      if (!userSlug) {
        userSlug = generateUserSlug();
        await env.DB.prepare("UPDATE users SET slug = ?1 WHERE id = ?2").bind(userSlug, dbUser.id).run();
        dbUser.slug = userSlug;
      }

      const queryWs = url.searchParams.get("w");
      const targetWsIdentifier = queryWs || session.activeWorkspaceSlug || session.tenantId;
      let targetWs: Tenant | null = null;
      if (targetWsIdentifier) {
        const context = await authorizeWorkspace(env.DB, targetWsIdentifier, dbUser.id);
        if (!("response" in context)) targetWs = context.tenant;
      }
      if (!targetWs || targetWs.active !== 1) {
        targetWs = await env.DB.prepare(
          "SELECT t.* FROM tenants t LEFT JOIN workspace_members wm ON wm.workspace_id = t.id WHERE (t.owner_user_id = ?1 OR wm.user_id = ?1) AND t.active = 1 ORDER BY t.created_at ASC LIMIT 1"
        ).bind(dbUser.id).first<Tenant>();
      }

      if (targetWs && targetWs.active === 1) {
        const target = new URL(`/${userSlug}/${targetWs.slug || targetWs.id}`,url.origin);
        const instagramResult = url.searchParams.get('instagram_connection');
        if (instagramResult && /^[a-z_]{1,30}$/.test(instagramResult)) {
          target.searchParams.set('instagram_connection',instagramResult);
          target.hash = channelTab('instagram','conexao');
        }
        return Response.redirect(target.toString(),302);
      }
      return Response.redirect(`${url.origin}/${userSlug}/home`, 302);
    }

    // 4) PAINEL GLOBAL SUPER ADMIN - PROTEGIDO POR SESSÃO + ROLE SUPERADMIN + ALLOWLIST
    if (url.pathname === '/admin') {
      const auth = await requireSuperAdmin(request, env, true);
      if ("response" in auth) return auth.response;
      return htmlResponse(ADMIN_HTML);
    }

    // 4.1) ROTEAMENTO DINÂMICO DE SLUGS: /:userSlug/home E /:userSlug/:workspaceSlug
    const homeMatch = url.pathname.match(/^\/([a-zA-Z0-9_-]+)\/home(?:\/(torre-de-controle))?\/?$/);
    if (homeMatch) {
      const routeUserSlug = homeMatch[1];
      const session = await getSessionFromRequest(request, env.AUTH_SECRET);
      if (!session) {
        return Response.redirect(`${url.origin}/login`, 302);
      }
      const dbUser = await getUserById(env.DB, session.userId);
      if (!dbUser || dbUser.active === 0) {
        return Response.redirect(`${url.origin}/login`, 302);
      }
      if (isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
        return Response.redirect(`${url.origin}/admin`, 302);
      }
      let userSlug = dbUser.slug;
      if (!userSlug) {
        userSlug = generateUserSlug();
        await env.DB.prepare("UPDATE users SET slug = ?1 WHERE id = ?2").bind(userSlug, dbUser.id).run();
        dbUser.slug = userSlug;
      }
      if (homeMatch[2]) {
        const workspace = url.searchParams.get('negocio') || '';
        const period = url.searchParams.get('periodo') || '';
        if (routeUserSlug !== userSlug) return Response.redirect(url.origin + towerPath(userSlug,workspace,period),302);
        const workspaceSlug = /^[a-zA-Z0-9_-]+$/.test(workspace) ? workspace : null;
        const tower = { workspaceSlug, invalidSelection:Boolean(workspace && !workspaceSlug) };
        return htmlResponse(inboxHtml(await publishedOffers(env.DB),userSlug,'',dbUser.name,tower),200,{ 'Cache-Control':'no-store' });
      }
      if (routeUserSlug !== userSlug) {
        return Response.redirect(`${url.origin}/${userSlug}/home`, 302);
      }
      const newToken = await createSessionToken(
        {
          userId: dbUser.id,
          userSlug: userSlug,
          tenantId: "",
          activeWorkspaceSlug: "",
          email: dbUser.email,
          name: dbUser.name,
          role: dbUser.role,
        },
        env.AUTH_SECRET
      );
      const inbox = htmlResponse(
        inboxHtml(await publishedOffers(env.DB), userSlug, "", dbUser.name),
        200,
        { "Set-Cookie": makeSessionCookie(newToken, isSecure) }
      );
      inbox.headers.set("Cache-Control", "no-store");
      return inbox;
    }

    const wsMatch = url.pathname.match(/^\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)(?:\/inbox)?\/?$/);
    if (wsMatch) {
      const routeUserSlug = wsMatch[1];
      const routeWsSlug = wsMatch[2];
      const reservedPrefixes = ['api', 'r', 'js', 'css', 'admin', 'checkout', 'webhook', 'login', 'cadastro', 'register', 'health', 'esqueci-senha', 'recuperar-senha', 'reset-password'];
      if (!reservedPrefixes.includes(routeUserSlug.toLowerCase()) && routeWsSlug !== 'home') {
        const session = await getSessionFromRequest(request, env.AUTH_SECRET);
        if (!session) {
          return Response.redirect(`${url.origin}/login`, 302);
        }
        const dbUser = await getUserById(env.DB, session.userId);
        if (!dbUser || dbUser.active === 0) {
          return Response.redirect(`${url.origin}/login`, 302);
        }
        if (isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
          return Response.redirect(`${url.origin}/admin`, 302);
        }
        let userSlug = dbUser.slug;
        if (!userSlug) {
          userSlug = generateUserSlug();
          await env.DB.prepare("UPDATE users SET slug = ?1 WHERE id = ?2").bind(userSlug, dbUser.id).run();
          dbUser.slug = userSlug;
        }

        const context = await authorizeWorkspace(env.DB, routeWsSlug, dbUser.id);
        if ('response' in context) {
          const message = context.response.status === 404 ? 'Negócio não encontrado ou inativo' : 'Acesso não autorizado';
          return htmlResponse(`<!DOCTYPE html><html lang="pt-BR"><body><h2>${message}</h2>
            <a href="/${userSlug}/home">Ir para a Home</a></body></html>`, context.response.status);
        }
        const { tenant: workspace } = context;

        if (routeUserSlug !== userSlug || url.pathname.endsWith('/inbox') || url.pathname.endsWith('/inbox/')) {
          const target = new URL(`/${userSlug}/${workspace.slug || workspace.id}`,url.origin);
          target.search = url.search;
          return Response.redirect(target.toString(),302);
        }

        const newToken = await createSessionToken(
          {
            userId: dbUser.id,
            userSlug: userSlug,
            tenantId: workspace.id,
            activeWorkspaceSlug: workspace.slug || workspace.id,
            email: dbUser.email,
            name: dbUser.name,
            role: dbUser.role,
          },
          env.AUTH_SECRET
        );

        const inbox = htmlResponse(
          inboxHtml(await publishedOffers(env.DB), userSlug, workspace.slug || workspace.id, dbUser.name),
          200,
          { "Set-Cookie": makeSessionCookie(newToken, isSecure) }
        );
        inbox.headers.set("Cache-Control", "no-store");
        return inbox;
      }
    }

  return null;
}
