import { accountOverviewPath } from '../shared/dashboard-navigation';
import { AppError } from '../shared/errors';
import { logError } from '../shared/log';
import { generateUserSlug } from '../shared/slug';
import type { Env } from '../shared/types';
import { createSessionToken, hasAuthSecret, hashPassword } from './auth';
import type { LoginResponse, RegistrationInput } from './auth-contract';
import { registrationTokenValid, validRegistrationEmail } from './registration-verification';
import { createRegisteredUserAndClearVerification, getUserByEmail } from './users-repo';

export async function registerAccount(
  body: RegistrationInput,
  env: Env,
): Promise<{ sessionToken: string; payload: LoginResponse & { userSlug: string } }> {
  try {
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';
    const token = body.verificationToken ?? '';
    if (
      !validRegistrationEmail(email) ||
      password.length < 8 ||
      password.length > 256 ||
      (body.confirmPassword !== undefined && body.confirmPassword !== password)
    ) {
      throw new AppError(400, undefined, 'Revise o e-mail e a senha.');
    }
    if (!hasAuthSecret(env.AUTH_SECRET)) {
      throw new AppError(503, undefined, 'Cadastro temporariamente indisponível.');
    }
    const authSecret = env.AUTH_SECRET!.trim();
    if (await getUserByEmail(env.DB, email)) {
      throw new AppError(409, undefined, 'Este e-mail já está cadastrado. Acesse sua conta.');
    }
    if (!(await registrationTokenValid(env.DB, email, token, authSecret))) {
      throw new AppError(
        403,
        undefined,
        'Confirme seu e-mail com o código antes de criar a conta.',
      );
    }

    const userSlug = generateUserSlug();
    const hash = await hashPassword(password);
    const now = new Date().toISOString();
    await createRegisteredUserAndClearVerification(env.DB, userSlug, email, hash, now);

    const user = await getUserByEmail(env.DB, email);
    if (!user) throw new Error('REGISTER_USER_MISSING');
    const sessionToken = await createSessionToken(
      {
        userId: user.id,
        userSlug,
        tenantId: '',
        activeWorkspaceSlug: '',
        email,
        name: '',
        role: 'user',
        sessionVersion: user.session_version ?? 1,
      },
      env.AUTH_SECRET,
    );
    return {
      sessionToken,
      payload: {
        success: true,
        redirect: accountOverviewPath(userSlug),
        userSlug,
        user: { name: '', email, role: 'user', slug: userSlug, tenantId: '' },
      },
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (String(error).includes('UNIQUE')) {
      throw new AppError(409, undefined, 'Este e-mail já está cadastrado.');
    }
    logError('REGISTER_FAILED', { error });
    throw new AppError(500, undefined, 'Não foi possível concluir o cadastro.');
  }
}
