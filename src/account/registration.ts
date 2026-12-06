import { accountOverviewPath } from '../shared/dashboard-navigation';
import { jsonResponse } from '../shared/http';
import { logError } from '../shared/log';
import { generateUserSlug } from '../shared/slug';
import type { Env } from '../shared/types';
import { createSessionToken, hasAuthSecret, hashPassword, makeSessionCookie } from './auth';
import type { RegistrationInput } from './auth-contract';
import { registrationTokenValid, validRegistrationEmail } from './registration-verification';
import { createRegisteredUserAndClearVerification, getUserByEmail } from './users-repo';

export async function registerAccount(body: RegistrationInput, env: Env, isSecure: boolean) {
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
      return jsonResponse({ error: 'Revise o e-mail e a senha.' }, 400);
    }
    if (!hasAuthSecret(env.AUTH_SECRET))
      return jsonResponse({ error: 'Cadastro temporariamente indisponível.' }, 503);
    const authSecret = env.AUTH_SECRET!.trim();
    if (await getUserByEmail(env.DB, email))
      return jsonResponse({ error: 'Este e-mail já está cadastrado. Acesse sua conta.' }, 409);
    if (!(await registrationTokenValid(env.DB, email, token, authSecret))) {
      return jsonResponse(
        { error: 'Confirme seu e-mail com o código antes de criar a conta.' },
        403,
      );
    }

    const userSlug = generateUserSlug();
    const hash = await hashPassword(password);
    const now = new Date().toISOString();
    await createRegisteredUserAndClearVerification(env.DB, userSlug, email, hash, now);

    const user = await getUserByEmail(env.DB, email);
    if (!user) throw new Error('REGISTER_USER_MISSING');
    const session = await createSessionToken(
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
    return jsonResponse(
      {
        success: true,
        redirect: accountOverviewPath(userSlug),
        userSlug,
        user: { name: '', email, role: 'user', slug: userSlug, tenantId: '' },
      },
      201,
      { 'Set-Cookie': makeSessionCookie(session, isSecure) },
    );
  } catch (error) {
    if (String(error).includes('UNIQUE'))
      return jsonResponse({ error: 'Este e-mail já está cadastrado.' }, 409);
    logError('REGISTER_FAILED', { error });
    return jsonResponse({ error: 'Não foi possível concluir o cadastro.' }, 500);
  }
}
