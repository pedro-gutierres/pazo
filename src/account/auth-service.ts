import { accountOverviewPath } from '../shared/dashboard-navigation';
import { sendPasswordResetEmail } from '../shared/email';
import { AppError } from '../shared/errors';
import { timingSafeEqual } from '../shared/http';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';
import { authenticateAccount, selectedWorkspace } from './api-auth';
import {
  createSessionToken,
  hasAuthSecret,
  hashAuthSecret,
  hashPassword,
  isSuperAdminAuthorized,
  verifyPassword,
} from './auth';
import type { AuthEmailInput, LoginInput, PasswordResetInput } from './auth-contract';
import type { RequestPortalContext } from './portal-host';
import {
  AUTH_RATE_LIMITS,
  MAX_PASSWORD_RESET_ATTEMPTS,
  clearRateLimit,
  consumeRateLimit,
  extractClientIp,
  peekRateLimit,
  releaseRateLimit,
  tooManyRequestsError,
} from './rate-limit';
import { resolvePortalLandingPath, resolveUserTeamRole } from './team-access';
import {
  consumePasswordReset,
  createPasswordReset,
  ensureUserSlug,
  findLatestActivePasswordReset,
  getUserByEmail,
  markPasswordResetUsed,
  reservePasswordResetAttempt,
  revokeUserSessions,
  type UserRecord,
} from './users-repo';

export type LoginResult = {
  sessionToken: string;
  payload: {
    success: true;
    redirect: string;
    user: {
      name: string;
      email: string;
      role: string;
      slug: string | undefined;
      tenantId: string;
    };
  };
};

async function issueLoginResult(
  user: UserRecord,
  redirect: string,
  env: Env,
  teamId?: string,
): Promise<LoginResult> {
  const sessionToken = await createSessionToken(
    {
      userId: user.id,
      userSlug: user.slug,
      tenantId: '',
      ...(teamId ? { teamId } : {}),
      email: user.email,
      name: user.name,
      role: user.role,
      sessionVersion: user.session_version ?? 1,
    },
    env.AUTH_SECRET,
  );
  return {
    sessionToken,
    payload: {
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
  };
}

export async function loginAccount(
  request: Request,
  env: Env,
  portal: RequestPortalContext,
  readBody: () => Promise<LoginInput>,
): Promise<LoginResult> {
  try {
    if (!hasAuthSecret(env.AUTH_SECRET)) {
      logError('AUTH_SECRET_MISSING', { details: { context: 'login' } });
      throw new AppError(503, undefined, 'Autenticação temporariamente indisponível.');
    }

    // O IP bloqueado recebe 429 antes de o corpo ser lido. Depois, cada tentativa é
    // reservada antes de conferir a senha (pedidos simultâneos não furam o limite), e
    // quem acerta devolve a reserva.
    const clientIp = extractClientIp(request);
    const tooManyLogins = (retryAfterSeconds: number) =>
      tooManyRequestsError(
        'Muitas tentativas de login. Aguarde alguns minutos antes de tentar novamente.',
        retryAfterSeconds,
      );
    const ipStatus = await peekRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_IP, clientIp);
    if (!ipStatus.allowed) throw tooManyLogins(ipStatus.retryAfterSeconds);

    const body = await readBody();
    const email = body.email?.trim().toLowerCase();
    const password = body.password ?? '';
    if (!email || !password) {
      throw new AppError(400, undefined, 'E-mail e senha são obrigatórios.');
    }

    const ipLimit = await consumeRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_IP, clientIp);
    if (!ipLimit.allowed) throw tooManyLogins(ipLimit.retryAfterSeconds);
    const accountLimitKey = `${clientIp}:${email}`;
    const accountLimit = await consumeRateLimit(
      env.DB,
      AUTH_RATE_LIMITS.LOGIN_ACCOUNT,
      accountLimitKey,
    );
    if (!accountLimit.allowed) {
      throw tooManyRequestsError(
        'Muitas tentativas inválidas para esta conta. Tente novamente mais tarde.',
        accountLimit.retryAfterSeconds,
      );
    }

    const user = await getUserByEmail(env.DB, email);
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      throw new AppError(401, undefined, 'Credenciais inválidas. Verifique seu e-mail e senha.');
    }

    await Promise.all([
      releaseRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_IP, clientIp),
      clearRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_ACCOUNT, accountLimitKey),
    ]);

    if (user.active === 0) {
      throw new AppError(403, undefined, 'Sua conta foi pausada pelo administrador.');
    }

    await ensureUserSlug(env.DB, user);
    const isSuperAdmin = isSuperAdminAuthorized(user.email, user.role, env);

    if (portal.kind === 'main') {
      if (user.account_kind === 'team_only' && !isSuperAdmin) {
        throw new AppError(
          403,
          'TEAM_ONLY_ACCOUNT',
          'Esta conta pertence a uma equipe. Acesse pelo endereço exclusivo da sua equipe.',
        );
      }
      const redirect = isSuperAdmin ? '/admin' : accountOverviewPath(user.slug);
      return issueLoginResult(user, redirect, env);
    }

    if (portal.kind === 'team') {
      const teamRole = await resolveUserTeamRole(env.DB, portal.team, user.id);
      if (!teamRole) {
        throw new AppError(403, undefined, 'Esta conta não possui acesso ao portal desta equipe.');
      }
      const redirect = await resolvePortalLandingPath(env.DB, user, portal);
      return issueLoginResult(user, redirect, env, portal.team.id);
    }

    throw new AppError(404, undefined, 'Portal de equipe não encontrado.');
  } catch (err) {
    if (err instanceof AppError) throw err;
    logError('API_ROUTE_FAILED', {
      error: err,
      details: { method: 'POST', route: '/api/auth/login' },
    });
    throw new AppError(500, undefined, 'Erro interno ao autenticar.');
  }
}

export async function logoutAllSessions(
  request: Request,
  env: Env,
  portal: RequestPortalContext,
): Promise<{ success: true }> {
  const auth = await authenticateAccount(request, env, portal);
  await revokeUserSessions(env.DB, auth.user.id);
  return { success: true };
}

export async function requestPasswordReset(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
  readBody: () => Promise<AuthEmailInput>,
): Promise<{ success: true; message: string }> {
  try {
    const authSecret = env.AUTH_SECRET?.trim();
    if (!authSecret) {
      throw new AppError(503, undefined, 'Recuperação de senha temporariamente indisponível.');
    }

    const clientIp = extractClientIp(request);
    const ipLimit = await consumeRateLimit(env.DB, AUTH_RATE_LIMITS.FORGOT_IP, clientIp);
    if (!ipLimit.allowed) {
      throw tooManyRequestsError(
        'Muitas solicitações de recuperação. Aguarde alguns minutos antes de tentar novamente.',
        ipLimit.retryAfterSeconds,
      );
    }

    const body = await readBody();
    const email = body.email?.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new AppError(400, undefined, 'Informe um e-mail válido.');
    }

    // Cooldown antes da consulta ao DB: bloqueia spam de e-mail sem permitir enumeração de contas.
    const emailCooldown = await consumeRateLimit(
      env.DB,
      AUTH_RATE_LIMITS.FORGOT_EMAIL_COOLDOWN,
      email,
    );
    if (!emailCooldown.allowed) {
      throw tooManyRequestsError(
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

    return {
      success: true,
      message: 'Se o e-mail estiver cadastrado, enviamos as instruções e o código de recuperação.',
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    logError('API_ROUTE_FAILED', {
      error: err,
      details: { method: 'POST', route: '/api/auth/forgot-password' },
    });
    throw new AppError(500, undefined, 'Não foi possível processar a recuperação de senha.');
  }
}

async function exhaustResetAttempts(db: D1Database, resetId: number): Promise<never> {
  await markPasswordResetUsed(db, resetId);
  throw tooManyRequestsError(
    'Muitas tentativas inválidas. Solicite uma nova recuperação de senha.',
    60,
  );
}

export async function confirmPasswordReset(
  request: Request,
  env: Env,
  readBody: () => Promise<PasswordResetInput>,
): Promise<{ success: true; message: string }> {
  try {
    const authSecret = env.AUTH_SECRET?.trim();
    if (!authSecret) {
      throw new AppError(503, undefined, 'Redefinição de senha temporariamente indisponível.');
    }

    // Mesmo desenho do login: 429 cedo para o IP bloqueado, reserva atômica antes de
    // conferir o código e devolução da reserva no acerto.
    const clientIp = extractClientIp(request);
    const tooManyResets = (retryAfterSeconds: number) =>
      tooManyRequestsError(
        'Muitas tentativas de redefinição. Aguarde alguns minutos antes de tentar novamente.',
        retryAfterSeconds,
      );
    const ipStatus = await peekRateLimit(env.DB, AUTH_RATE_LIMITS.RESET_IP, clientIp);
    if (!ipStatus.allowed) throw tooManyResets(ipStatus.retryAfterSeconds);

    const body = await readBody();
    const email = body.email?.trim().toLowerCase();
    const token = body.token?.trim();
    const code = body.code?.trim();
    const newPassword = body.newPassword ?? '';

    if (!email || (!token && !code)) {
      throw new AppError(400, undefined, 'E-mail e código de verificação são obrigatórios.');
    }
    if (newPassword.length < 8 || newPassword.length > 256) {
      throw new AppError(400, undefined, 'A nova senha deve ter no mínimo 8 caracteres.');
    }

    const ipLimit = await consumeRateLimit(env.DB, AUTH_RATE_LIMITS.RESET_IP, clientIp);
    if (!ipLimit.allowed) throw tooManyResets(ipLimit.retryAfterSeconds);

    const invalidMessage = 'Código ou link de recuperação inválido ou já utilizado.';
    const user = await getUserByEmail(env.DB, email);
    const reset =
      user && user.active !== 0 ? await findLatestActivePasswordReset(env.DB, email) : null;
    if (!user || user.active === 0 || !reset) {
      throw new AppError(400, undefined, invalidMessage);
    }

    if (Date.parse(reset.expires_at) < Date.now()) {
      await markPasswordResetUsed(env.DB, reset.id);
      throw new AppError(
        400,
        undefined,
        'Código de recuperação expirado. Solicite um novo código.',
      );
    }

    const attempt = await reservePasswordResetAttempt(
      env.DB,
      reset.id,
      MAX_PASSWORD_RESET_ATTEMPTS,
    );
    if (attempt === null) return exhaustResetAttempts(env.DB, reset.id);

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
      if (attempt >= MAX_PASSWORD_RESET_ATTEMPTS) return exhaustResetAttempts(env.DB, reset.id);
      throw new AppError(400, undefined, invalidMessage);
    }

    const newHash = await hashPassword(newPassword);
    if (!(await consumePasswordReset(env.DB, reset.id, email, newHash))) {
      throw new AppError(400, undefined, invalidMessage);
    }
    await releaseRateLimit(env.DB, AUTH_RATE_LIMITS.RESET_IP, clientIp);
    await clearRateLimit(env.DB, AUTH_RATE_LIMITS.LOGIN_ACCOUNT, `${clientIp}:${email}`);

    return {
      success: true,
      message: 'Senha atualizada com sucesso! Você já pode entrar com sua nova senha.',
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    logError('API_ROUTE_FAILED', {
      error: err,
      details: { method: 'POST', route: '/api/auth/reset-password' },
    });
    throw new AppError(500, undefined, 'Não foi possível redefinir a senha.');
  }
}

export async function inspectAuthSession(
  request: Request,
  env: Env,
  portal: RequestPortalContext,
  workspaceResolver: {
    authorizeWorkspace: (
      db: D1Database,
      identifier: string,
      userId: number,
      activePortal?: RequestPortalContext,
    ) => Promise<{
      tenant: import('../shared/types').Tenant;
      workspaceRole: import('../shared/types').WorkspaceRole;
      canManageWorkspace: boolean;
      canManageBilling: boolean;
    }>;
    loadWorkspaceAccess: (
      db: D1Database,
      tenant: import('../shared/types').Tenant,
    ) => Promise<import('./workspace-contract').WorkspaceAccess>;
  },
): Promise<
  | { authenticated: false }
  | {
      authenticated: true;
      portal:
        | {
            kind: 'team';
            teamId: string;
            teamName: string;
            teamSlug: string;
            teamRole: import('../shared/types').WorkspaceRole | null;
          }
        | { kind: 'main' };
      user: {
        userId: number;
        slug: string | undefined;
        tenantId: string;
        name: string;
        email: string;
        role: string;
        accountKind: string;
        isSuperAdmin: boolean;
        workspaceRole: import('../shared/types').WorkspaceRole | null;
        canManageWorkspace: boolean;
        canManageBilling: boolean;
      };
      access: import('./workspace-contract').WorkspaceAccess | null;
    }
> {
  let auth: Awaited<ReturnType<typeof authenticateAccount>>;
  try {
    auth = await authenticateAccount(request, env, portal);
  } catch (err) {
    if (err instanceof AppError && err.status === 401) {
      return { authenticated: false };
    }
    throw err;
  }
  const { user: dbUser, session, portal: activePortal, teamRole } = auth;
  const isSuperAdmin = isSuperAdminAuthorized(dbUser.email, dbUser.role, env);
  const identifier =
    request.headers.get('X-Workspace-Slug') === '' ? null : selectedWorkspace(request, session);
  const workspace =
    identifier && !isSuperAdmin
      ? await workspaceResolver.authorizeWorkspace(env.DB, identifier, dbUser.id, activePortal)
      : null;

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

  return {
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
    access: workspace
      ? await workspaceResolver.loadWorkspaceAccess(env.DB, workspace.tenant)
      : null,
  };
}
