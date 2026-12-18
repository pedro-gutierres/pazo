// E-mail e senha de quem já entrou: conferência da senha atual e troca de e-mail com código.
import { AppError } from '../shared/errors';
import type { Env } from '../shared/types';
import type { AuthenticatedAccount } from './api-auth';
import { verifyPassword } from './auth';
import type { AccountEmailCodeInput, AccountEmailInput } from './profile-contract';
import {
  AUTH_RATE_LIMITS,
  clearRateLimit,
  consumeRateLimit,
  tooManyRequestsError,
} from './rate-limit';
import { deleteRegistrationVerificationByEmail } from './registration-repo';
import { checkEmailCode, requireEmailAndSecret, sendEmailCode } from './registration-verification';
import { getUserByEmail, updateUserEmailAndBumpSession, type UserRecord } from './users-repo';

export const tooManyPasswordAttempts = (retryAfterSeconds: number) =>
  tooManyRequestsError(
    'Muitas tentativas incorretas de senha. Aguarde alguns minutos antes de tentar novamente.',
    retryAfterSeconds,
  );

/** A tentativa é reservada antes de conferir a senha, e quem acerta zera a conta. */
export async function requireCurrentPassword(env: Env, user: UserRecord, password: string) {
  const policy = AUTH_RATE_LIMITS.PASSWORD_CHANGE_USER;
  const limit = await consumeRateLimit(env.DB, policy, String(user.id));
  if (!limit.allowed) throw tooManyPasswordAttempts(limit.retryAfterSeconds);
  if (!(await verifyPassword(password, user.password_hash))) {
    throw new AppError(400, undefined, 'Senha atual incorreta.');
  }
  await clearRateLimit(env.DB, policy, String(user.id));
}

function requireOwnPortal(account: AuthenticatedAccount) {
  if (account.portal.kind === 'team') {
    throw new AppError(
      403,
      undefined,
      'Para trocar o e-mail, entre por pazo.dev ou fale com quem convidou você.',
    );
  }
}

const emailTaken = () => new AppError(409, undefined, 'Este e-mail já está cadastrado.');

/** O código vale só para a conta que o pediu. */
const codeScope = (userId: number) => `account:${userId}:`;

/** Confere a senha e manda o código ao e-mail novo. O e-mail da conta ainda não muda. */
export async function requestEmailChange(
  env: Env,
  account: AuthenticatedAccount,
  body: AccountEmailCodeInput,
): Promise<{ success: true; email: string }> {
  requireOwnPortal(account);
  const { email, authSecret } = requireEmailAndSecret(body, env);
  if (email === account.user.email) {
    throw new AppError(400, undefined, 'Este já é o seu e-mail.');
  }
  if (!body.currentPassword) throw new AppError(400, undefined, 'Informe sua senha atual.');
  await requireCurrentPassword(env, account.user, body.currentPassword);
  if (await getUserByEmail(env.DB, email)) throw emailTaken();
  await sendEmailCode(env, email, authSecret, codeScope(account.user.id));
  return { success: true, email };
}

/** Troca o e-mail com o código recebido nele e derruba as outras sessões. */
export async function confirmEmailChange(
  env: Env,
  account: AuthenticatedAccount,
  body: AccountEmailInput,
): Promise<{ email: string; sessionVersion: number }> {
  requireOwnPortal(account);
  const { email, authSecret } = requireEmailAndSecret(body, env);
  await checkEmailCode(env.DB, email, body.code ?? '', authSecret, codeScope(account.user.id));
  let sessionVersion: number | null;
  try {
    sessionVersion = await updateUserEmailAndBumpSession(env.DB, account.user.id, email);
  } catch (error) {
    if (String(error).includes('UNIQUE')) throw emailTaken();
    throw error;
  }
  if (!sessionVersion) {
    throw new AppError(500, undefined, 'Não foi possível atualizar o e-mail.');
  }
  await deleteRegistrationVerificationByEmail(env.DB, email);
  return { email, sessionVersion };
}
