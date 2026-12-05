import {
  authenticateAccount,
  authorizeWorkspace,
  requireSuperAdmin,
  selectedWorkspace,
} from '../account/api-auth';
import {
  authEmailBody,
  loginBody,
  passwordResetBody,
  registrationBody,
  registrationVerifyBody,
} from '../account/auth-contract';
import { loadWorkspaceAccess, registerAccount } from '../account/onboarding';
import { handleRegistrationVerification } from '../account/registration-verification';
import type { Env } from '../shared/types';
import {
  getUserByEmail,
  listAdminOverview,
  createPasswordReset,
  findLatestActivePasswordReset,
  reservePasswordResetAttempt,
  markPasswordResetUsed,
  consumePasswordReset,
  revokeUserSessions,
  ensureUserSlug,
} from '../account';
import { sendPasswordResetEmail } from '../account/email';
import {
  createSessionToken,
  hasAuthSecret,
  hashAuthSecret,
  hashPassword,
  verifyPassword,
  makeSessionCookie,
  makeLogoutCookie,
  isSuperAdminAuthorized,
} from '../account/auth';
import {
  AUTH_RATE_LIMITS,
  MAX_PASSWORD_RESET_ATTEMPTS,
  clearRateLimit,
  consumeRateLimit,
  peekRateLimit,
  extractClientIp,
  releaseRateLimit,
  tooManyRequestsResponse,
} from '../account/rate-limit';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody, timingSafeEqual } from '../shared/http';
import { billingAdmin } from '../billing/offer-migrations';
import { accountOverviewPath } from '../shared/dashboard-navigation';
import type { RequestPortalContext } from '../account/portal-host';
import { resolvePortalLandingPath, resolveUserTeamRole } from '../account/team-access';
import { logError } from '../shared/log';

export { runDayBeforeConfirmations } from '../agenda/confirmations';

const authBodyLimit = 32 * 1024;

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
    const schema =
      url.pathname === '/api/auth/register/verify' ? registrationVerifyBody : authEmailBody;
    const body = await readJsonBody(request, schema, authBodyLimit);
    return handleRegistrationVerification(body, env, url.pathname);
  }
  if (url.pathname === '/api/auth/register' && request.method === 'POST') {
    if (portal.kind !== 'main')
      return jsonResponse({ error: 'Cadastro indisponível neste portal.' }, 404);
    const body = await readJsonBody(request, registrationBody, authBodyLimit);
    return registerAccount(body, env, isSecure);
  }

  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    try {
      if (!hasAuthSecret(env.AUTH_SECRET)) {
        logError('AUTH_SECRET_MISSING', { details: { context: 'login' } });
        return jsonResponse({ error: 'Autenticação temporariamente indisponível.' }, 503);
      }

      // O IP bloqueado recebe 429 antes de o corpo ser lido. Depois, cada tentativa é
      // reservada antes de conferir a senha (pedidos simultâneos não furam o limite), e
      // quem acerta devolve a reserva.
      const clientIp = extractClientIp(request);
      const tooManyLogins = (retryAfterSeconds: number) =>
        tooManyRequestsResponse(
          'Muitas tentativas de login. Aguarde alguns minutos antes de tentar novamente.',
          retryAfterSeconds,
        );
      const ipStatus = await peekRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_IP, clientIp);
      if (!ipStatus.allowed) return tooManyLogins(ipStatus.retryAfterSeconds);

      const body = await readJsonBody(request, loginBody, authBodyLimit);
      const email = body.email?.trim().toLowerCase();
      const password = body.password ?? '';

      if (!email || !password) {
        return jsonResponse({ error: 'E-mail e senha são obrigatórios.' }, 400);
      }

      const ipLimit = await consumeRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_IP, clientIp);
      if (!ipLimit.allowed) return tooManyLogins(ipLimit.retryAfterSeconds);
      const accountLimitKey = `${clientIp}:${email}`;
      const accountLimit = await consumeRateLimit(
        env.DB,
        AUTH_RATE_LIMITS.LOGIN_ACCOUNT,
        accountLimitKey,
      );
      if (!accountLimit.allowed) {
        return tooManyRequestsResponse(
          'Muitas tentativas inválidas para esta conta. Tente novamente mais tarde.',
          accountLimit.retryAfterSeconds,
        );
      }

      const user = await getUserByEmail(env.DB, email);
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        return jsonResponse({ error: 'Credenciais inválidas. Verifique seu e-mail e senha.' }, 401);
      }

      await Promise.all([
        releaseRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_IP, clientIp),
        clearRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_ACCOUNT, accountLimitKey),
      ]);

      if (user.active === 0) {
        return jsonResponse({ error: 'Sua conta foi pausada pelo administrador.' }, 403);
      }

      await ensureUserSlug(env.DB, user);

      const isSuperAdmin = isSuperAdminAuthorized(user.email, user.role, env);
      const sessionVersion = user.session_version ?? 1;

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
            sessionVersion,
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
            sessionVersion,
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
      if (err instanceof AppError) throw err;
      logError('API_ROUTE_FAILED', {
        error: err,
        details: { method: 'POST', route: '/api/auth/login' },
      });
      return jsonResponse({ error: 'Erro interno ao autenticar.' }, 500);
    }
  }

  if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
    return jsonResponse({ success: true }, 200, { 'Set-Cookie': makeLogoutCookie(isSecure) });
  }

  if (url.pathname === '/api/auth/logout-all' && request.method === 'POST') {
    const auth = await authenticateAccount(request, env, portal);
    if ('response' in auth) return auth.response;
    await revokeUserSessions(env.DB, auth.user.id);
    return jsonResponse({ success: true }, 200, { 'Set-Cookie': makeLogoutCookie(isSecure) });
  }

  if (url.pathname === '/api/auth/forgot-password' && request.method === 'POST') {
    try {
      if (!hasAuthSecret(env.AUTH_SECRET)) {
        return jsonResponse({ error: 'Recuperação de senha temporariamente indisponível.' }, 503);
      }
      const authSecret = env.AUTH_SECRET!.trim();

      const clientIp = extractClientIp(request);
      const ipLimit = await consumeRateLimit(env.DB, AUTH_RATE_LIMITS.FORGOT_IP, clientIp);
      if (!ipLimit.allowed) {
        return tooManyRequestsResponse(
          'Muitas solicitações de recuperação. Aguarde alguns minutos antes de tentar novamente.',
          ipLimit.retryAfterSeconds,
        );
      }

      const body = await readJsonBody(request, authEmailBody, authBodyLimit);
      const email = body.email?.trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
      }

      // Cooldown antes da consulta ao DB: bloqueia spam de e-mail sem permitir enumeração de contas.
      const emailCooldown = await consumeRateLimit(
        env.DB,
        AUTH_RATE_LIMITS.FORGOT_EMAIL_COOLDOWN,
        email,
      );
      if (!emailCooldown.allowed) {
        return tooManyRequestsResponse(
          'Aguarde um minuto antes de solicitar outro código de recuperação.',
          emailCooldown.retryAfterSeconds,
        );
      }

      const user = await getUserByEmail(env.DB, email);
      let allowedForPortal = Boolean(user && user.active !== 0);
      if (allowedForPortal && user && portal.kind === 'team') {
        allowedForPortal = Boolean(await resolveUserTeamRole(env.DB, portal.team, user.id));
      }
      if (allowedForPortal && user) {
        const arr = new Uint32Array(1);
        crypto.getRandomValues(arr);
        const code = String(100000 + ((arr[0] ?? 0) % 900000));
        const token = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

        const [codeHash, tokenHash] = await Promise.all([
          hashAuthSecret(authSecret, 'pwd-reset-code', `${email}:${code}`),
          hashAuthSecret(authSecret, 'pwd-reset-token', `${email}:${token}`),
        ]);

        await createPasswordReset(env.DB, email, codeHash, tokenHash, expiresAt);

        const resetUrl = `${url.origin}/login?action=reset&email=${encodeURIComponent(email)}&token=${encodeURIComponent(token)}`;
        try {
          const emailRes = await sendPasswordResetEmail(env, email, resetUrl, code);
          if (!emailRes.success) {
            logError('FORGOT_PASSWORD_EMAIL_FAILED', {
              tenant_id: user.tenant_id,
              details: { user_id: user.id },
            });
          }
        } catch (err) {
          logError('FORGOT_PASSWORD_EMAIL_EXCEPTION', {
            tenant_id: user.tenant_id,
            error: err,
            details: { user_id: user.id },
          });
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
      if (err instanceof AppError) throw err;
      logError('API_ROUTE_FAILED', {
        error: err,
        details: { method: 'POST', route: '/api/auth/forgot-password' },
      });
      return jsonResponse({ error: 'Não foi possível processar a recuperação de senha.' }, 500);
    }
  }

  if (url.pathname === '/api/auth/reset-password' && request.method === 'POST') {
    try {
      if (!hasAuthSecret(env.AUTH_SECRET)) {
        return jsonResponse({ error: 'Redefinição de senha temporariamente indisponível.' }, 503);
      }
      const authSecret = env.AUTH_SECRET!.trim();

      // Mesmo desenho do login: 429 cedo para o IP bloqueado, reserva atômica antes de
      // conferir o código e devolução da reserva no acerto.
      const clientIp = extractClientIp(request);
      const tooManyResets = (retryAfterSeconds: number) =>
        tooManyRequestsResponse(
          'Muitas tentativas de redefinição. Aguarde alguns minutos antes de tentar novamente.',
          retryAfterSeconds,
        );
      const ipStatus = await peekRateLimit(env.DB, AUTH_RATE_LIMITS.RESET_IP, clientIp);
      if (!ipStatus.allowed) return tooManyResets(ipStatus.retryAfterSeconds);

      const body = await readJsonBody(request, passwordResetBody, authBodyLimit);
      const email = body.email?.trim().toLowerCase();
      const token = body.token?.trim();
      const code = body.code?.trim();
      const newPassword = body.newPassword ?? '';

      if (!email || (!token && !code)) {
        return jsonResponse({ error: 'E-mail e código de verificação são obrigatórios.' }, 400);
      }

      if (newPassword.length < 8 || newPassword.length > 256) {
        return jsonResponse({ error: 'A nova senha deve ter no mínimo 8 caracteres.' }, 400);
      }

      const ipLimit = await consumeRateLimit(env.DB, AUTH_RATE_LIMITS.RESET_IP, clientIp);
      if (!ipLimit.allowed) return tooManyResets(ipLimit.retryAfterSeconds);

      const invalidMessage = 'Código ou link de recuperação inválido ou já utilizado.';
      const user = await getUserByEmail(env.DB, email);
      const reset =
        user && user.active !== 0 ? await findLatestActivePasswordReset(env.DB, email) : null;

      if (!user || user.active === 0 || !reset) {
        return jsonResponse({ error: invalidMessage }, 400);
      }

      if (Date.parse(reset.expires_at) < Date.now()) {
        await markPasswordResetUsed(env.DB, reset.id);
        return jsonResponse(
          { error: 'Código de recuperação expirado. Solicite um novo código.' },
          400,
        );
      }

      const attempt = await reservePasswordResetAttempt(
        env.DB,
        reset.id,
        MAX_PASSWORD_RESET_ATTEMPTS,
      );
      if (attempt === null) {
        await markPasswordResetUsed(env.DB, reset.id);
        return tooManyRequestsResponse(
          'Muitas tentativas inválidas. Solicite uma nova recuperação de senha.',
          60,
        );
      }

      let matched = false;
      if (token) {
        const givenTokenHash = await hashAuthSecret(
          authSecret,
          'pwd-reset-token',
          `${email}:${token}`,
        );
        matched = await timingSafeEqual(givenTokenHash, reset.token_hash);
      }
      if (!matched && code) {
        const [givenCodeHash, givenAsTokenHash] = await Promise.all([
          hashAuthSecret(authSecret, 'pwd-reset-code', `${email}:${code}`),
          hashAuthSecret(authSecret, 'pwd-reset-token', `${email}:${code}`),
        ]);
        matched =
          (await timingSafeEqual(givenCodeHash, reset.code_hash)) ||
          (await timingSafeEqual(givenAsTokenHash, reset.token_hash));
      }

      if (!matched) {
        if (attempt >= MAX_PASSWORD_RESET_ATTEMPTS) {
          await markPasswordResetUsed(env.DB, reset.id);
          return tooManyRequestsResponse(
            'Muitas tentativas inválidas. Solicite uma nova recuperação de senha.',
            60,
          );
        }
        return jsonResponse({ error: invalidMessage }, 400);
      }

      const newHash = await hashPassword(newPassword);
      if (!(await consumePasswordReset(env.DB, reset.id, email, newHash))) {
        return jsonResponse({ error: invalidMessage }, 400);
      }
      await releaseRateLimit(env.DB, AUTH_RATE_LIMITS.RESET_IP, clientIp);
      await clearRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_ACCOUNT, `${clientIp}:${email}`);

      return jsonResponse(
        {
          success: true,
          message: 'Senha atualizada com sucesso! Você já pode entrar com sua nova senha.',
        },
        200,
      );
    } catch (err) {
      if (err instanceof AppError) throw err;
      logError('API_ROUTE_FAILED', {
        error: err,
        details: { method: 'POST', route: '/api/auth/reset-password' },
      });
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
      return jsonResponse(overview, 200, { 'Cache-Control': 'no-store' });
    } catch (err) {
      logError('API_ROUTE_FAILED', {
        error: err,
        details: { method: 'GET', route: '/api/admin/overview' },
      });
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
