import {
  authenticateAccount,
  authorizeWorkspace,
  requireSuperAdmin,
  selectedWorkspace,
} from '../account/api-auth';
import { loadWorkspaceAccess, registerAccount } from '../account/onboarding';
import { handleRegistrationVerification } from '../account/registration-verification';
import type { Env } from '../shared/types';
import {
  getUserByEmail,
  listAdminOverview,
  createPasswordReset,
  findValidPasswordReset,
  consumePasswordReset,
} from '../db';
import { sendPasswordResetEmail } from '../account/email';
import {
  createSessionToken,
  hasAuthSecret,
  hashPassword,
  verifyPassword,
  makeSessionCookie,
  makeLogoutCookie,
  isSuperAdminAuthorized,
} from '../account/auth';
import { jsonResponse } from '../shared/http';
import { billingAdmin } from '../billing/offer-migrations';
import { generateUserSlug } from '../shared/slug';
import { accountOverviewPath } from '../shared/dashboard-navigation';
import type { RequestPortalContext } from '../account/portal-host';
import { resolvePortalLandingPath, resolveUserTeamRole } from '../account/team-access';

export { runDayBeforeConfirmations } from '../agenda/confirmations';

export async function handleAccountRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
): Promise<Response | null> {
  // -------------------------------------------------------------------------
  // APIS DE AUTENTICAÇÃO
  // -------------------------------------------------------------------------
  if (
    (url.pathname === '/api/auth/register/code' || url.pathname === '/api/auth/register/verify') &&
    request.method === 'POST'
  ) {
    if (portal.kind !== 'main')
      return jsonResponse({ error: 'Cadastro indisponível neste portal.' }, 404);
    return handleRegistrationVerification(request, env, url.pathname);
  }
  if (url.pathname === '/api/auth/register' && request.method === 'POST') {
    if (portal.kind !== 'main')
      return jsonResponse({ error: 'Cadastro indisponível neste portal.' }, 404);
    return registerAccount(request, env);
  }

  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    try {
      if (!hasAuthSecret(env.AUTH_SECRET)) {
        console.error('[SECURITY] Login recusado: AUTH_SECRET não configurado.');
        return jsonResponse({ error: 'Autenticação temporariamente indisponível.' }, 503);
      }

      const body = (await request.json()) as { email?: string; password?: string };
      const email = body.email?.trim().toLowerCase();
      const password = body.password ?? '';

      if (!email || !password) {
        return jsonResponse({ error: 'E-mail e senha são obrigatórios.' }, 400);
      }

      const user = await getUserByEmail(env.DB, email);
      if (!user) {
        return jsonResponse({ error: 'Credenciais inválidas. Verifique seu e-mail e senha.' }, 401);
      }

      const valid = await verifyPassword(password, user.password_hash);
      if (!valid) {
        return jsonResponse({ error: 'Credenciais inválidas. Verifique seu e-mail e senha.' }, 401);
      }

      if (user.active === 0) {
        return jsonResponse({ error: 'Sua conta foi pausada pelo administrador.' }, 403);
      }

      let userSlug = user.slug;
      if (!userSlug) {
        userSlug = generateUserSlug();
        await env.DB.prepare('UPDATE users SET slug = ?1 WHERE id = ?2')
          .bind(userSlug, user.id)
          .run();
        user.slug = userSlug;
      }

      const isSuperAdmin = isSuperAdminAuthorized(user.email, user.role, env);

      if (portal.kind === 'main') {
        if (user.account_kind === 'team_only' && !isSuperAdmin) {
          return jsonResponse(
            {
              error:
                'Esta conta pertence a uma equipe. Acesse pelo endereço exclusivo da sua equipe.',
              code: 'TEAM_ONLY_ACCOUNT',
            },
            403,
          );
        }

        const token = await createSessionToken(
          {
            userId: user.id,
            userSlug: user.slug,
            tenantId: '',
            email: user.email,
            name: user.name,
            role: user.role,
          },
          env.AUTH_SECRET,
        );

        return jsonResponse(
          {
            success: true,
            redirect: isSuperAdmin ? '/admin' : accountOverviewPath(user.slug),
            user: {
              name: user.name,
              email: user.email,
              role: user.role,
              slug: user.slug,
              tenantId: '',
            },
          },
          200,
          { 'Set-Cookie': makeSessionCookie(token, isSecure) },
        );
      }

      if (portal.kind === 'team') {
        const teamRole = await resolveUserTeamRole(env.DB, portal.team, user.id);
        if (!teamRole) {
          return jsonResponse(
            { error: 'Esta conta não possui acesso ao portal desta equipe.' },
            403,
          );
        }

        const token = await createSessionToken(
          {
            userId: user.id,
            userSlug: user.slug,
            tenantId: '',
            teamId: portal.team.id,
            email: user.email,
            name: user.name,
            role: user.role,
          },
          env.AUTH_SECRET,
        );
        const redirect = await resolvePortalLandingPath(env.DB, user, portal);

        return jsonResponse(
          {
            success: true,
            redirect,
            user: {
              name: user.name,
              email: user.email,
              role: user.role,
              slug: user.slug,
              tenantId: '',
            },
          },
          200,
          { 'Set-Cookie': makeSessionCookie(token, isSecure) },
        );
      }

      return jsonResponse({ error: 'Portal de equipe não encontrado.' }, 404);
    } catch (err) {
      console.error('Erro em /api/auth/login:', String(err));
      return jsonResponse({ error: 'Erro interno ao autenticar.' }, 500);
    }
  }

  if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
    return jsonResponse({ success: true }, 200, { 'Set-Cookie': makeLogoutCookie(isSecure) });
  }

  if (url.pathname === '/api/auth/forgot-password' && request.method === 'POST') {
    try {
      const body = (await request.json()) as { email?: string };
      const email = body.email?.trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
      }

      const user = await getUserByEmail(env.DB, email);
      let allowedForPortal = Boolean(user && user.active !== 0);
      if (allowedForPortal && user && portal.kind === 'team') {
        allowedForPortal = Boolean(await resolveUserTeamRole(env.DB, portal.team, user.id));
      }
      if (allowedForPortal && user) {
        const arr = new Uint32Array(1);
        crypto.getRandomValues(arr);
        const code = String(100000 + (arr[0] % 900000));
        const token = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

        await createPasswordReset(env.DB, email, code, token, expiresAt);

        const resetUrl = `${url.origin}/login?action=reset&email=${encodeURIComponent(email)}&code=${code}`;
        try {
          const emailRes = await sendPasswordResetEmail(env, email, resetUrl, code);
          if (!emailRes.success) {
            console.error('[FORGOT_PASSWORD_EMAIL_FAILED]', email, emailRes.error);
          }
        } catch (err) {
          console.error('[FORGOT_PASSWORD_EMAIL_EXCEPTION]', email, String(err));
        }
      }

      return jsonResponse(
        {
          success: true,
          message:
            'Se o e-mail estiver cadastrado, enviamos as instruções e o código de recuperação.',
        },
        200,
      );
    } catch (err) {
      console.error('Erro em /api/auth/forgot-password:', String(err));
      return jsonResponse({ error: 'Não foi possível processar a recuperação de senha.' }, 500);
    }
  }

  if (url.pathname === '/api/auth/reset-password' && request.method === 'POST') {
    try {
      const body = (await request.json()) as {
        email?: string;
        code?: string;
        newPassword?: string;
      };
      const email = body.email?.trim().toLowerCase();
      const code = body.code?.trim();
      const newPassword = body.newPassword ?? '';

      if (!email || !code) {
        return jsonResponse({ error: 'E-mail e código de verificação são obrigatórios.' }, 400);
      }

      if (newPassword.length < 8 || newPassword.length > 256) {
        return jsonResponse({ error: 'A nova senha deve ter no mínimo 8 caracteres.' }, 400);
      }

      const user = await getUserByEmail(env.DB, email);
      if (!user || user.active === 0) {
        return jsonResponse({ error: 'Conta não encontrada ou pausada.' }, 400);
      }

      const reset = await findValidPasswordReset(env.DB, email, code);
      if (!reset) {
        return jsonResponse({ error: 'Código de recuperação inválido ou já utilizado.' }, 400);
      }

      if (new Date(reset.expires_at).getTime() < Date.now()) {
        return jsonResponse(
          { error: 'Código de recuperação expirado. Solicite um novo código.' },
          400,
        );
      }

      const newHash = await hashPassword(newPassword);
      await consumePasswordReset(env.DB, reset.id, email, newHash);

      return jsonResponse(
        {
          success: true,
          message: 'Senha atualizada com sucesso! Você já pode entrar com sua nova senha.',
        },
        200,
      );
    } catch (err) {
      console.error('Erro em /api/auth/reset-password:', String(err));
      return jsonResponse({ error: 'Não foi possível redefinir a senha.' }, 500);
    }
  }

  if (url.pathname === '/api/auth/me') {
    const auth = await authenticateAccount(request, env, portal);
    if ('response' in auth) {
      if (auth.response.status === 401) {
        return jsonResponse({ authenticated: false }, 401, {
          'Set-Cookie': makeLogoutCookie(isSecure),
        });
      }
      return auth.response;
    }
    const { user: dbUser, session, portal: activePortal, teamRole } = auth;
    const isSuperAdmin = isSuperAdminAuthorized(dbUser.email, dbUser.role, env);
    const identifier =
      request.headers.get('X-Workspace-Slug') === '' ? null : selectedWorkspace(request, session);
    const workspace =
      identifier && !isSuperAdmin
        ? await authorizeWorkspace(env.DB, identifier, dbUser.id, activePortal)
        : null;
    if (workspace && 'response' in workspace) return workspace.response;

    const portalSummary =
      activePortal.kind === 'team'
        ? {
            kind: 'team' as const,
            teamId: activePortal.team.id,
            teamName: activePortal.team.name,
            teamSlug: activePortal.team.slug,
            teamRole,
          }
        : { kind: 'main' as const };

    return jsonResponse(
      {
        authenticated: true,
        portal: portalSummary,
        user: {
          userId: dbUser.id,
          slug: dbUser.slug,
          tenantId: workspace?.tenant.id ?? '',
          name: dbUser.name,
          email: dbUser.email,
          role: isSuperAdmin ? 'superadmin' : 'user',
          accountKind: dbUser.account_kind ?? 'owner',
          isSuperAdmin,
          workspaceRole: workspace?.workspaceRole ?? null,
          canManageWorkspace: workspace?.canManageWorkspace ?? false,
          canManageBilling: workspace?.canManageBilling ?? false,
        },
        access: workspace ? await loadWorkspaceAccess(env.DB, workspace.tenant) : null,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  // -------------------------------------------------------------------------
  // APIS DO SUPER ADMIN (VISÃO GLOBAL DO SAAS & GESTÃO DE TENANTS/USUÁRIOS)
  // -------------------------------------------------------------------------
  if (url.pathname === '/api/admin/overview' && request.method === 'GET') {
    const auth = await requireSuperAdmin(request, env, false, portal);
    if ('response' in auth) return auth.response;

    try {
      const overview = await listAdminOverview(env.DB);
      return jsonResponse(overview);
    } catch (err) {
      console.error('Erro em /api/admin/overview:', String(err));
      return jsonResponse({ error: 'Erro ao carregar visão global.' }, 500);
    }
  }

  if (url.pathname.startsWith('/api/admin/')) {
    const auth = await requireSuperAdmin(request, env, false, portal);
    if ('response' in auth) return auth.response;
    if (url.pathname === '/api/admin/billing' || url.pathname.startsWith('/api/admin/billing/'))
      return billingAdmin(request, env);
    return jsonResponse({ error: 'Painel de monitoramento somente leitura.' }, 405);
  }

  return null;
}
