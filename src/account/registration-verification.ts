import type { Env } from '../shared/types';
import { getUserByEmail } from './users-repo';
import { sendVerificationEmail } from '../shared/email';
import { hasAuthSecret } from './auth';
import type { AuthEmailInput, RegistrationVerificationInput } from './auth-contract';
import { AppError } from '../shared/errors';
import { timingSafeEqual } from '../shared/http';
import {
  AUTH_RATE_LIMITS,
  clearRateLimit,
  consumeRateLimit,
  tooManyRequestsError,
} from './rate-limit';
import {
  deleteRegistrationVerificationByEmail,
  findRegistrationVerificationToken,
  hasRegistrationVerificationForEmail,
  reserveRegistrationVerificationAttempt,
  saveRegistrationVerificationTokenHash,
  upsertRegistrationVerification,
} from './registration-repo';

const maxCodeAttempts = 5;

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validRegistrationEmail(email: string) {
  return email.length <= 254 && emailPattern.test(email);
}

async function digest(secret: string, value: string) {
  const bytes = new TextEncoder().encode(secret + ':' + value);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createRegistrationVerification(
  db: D1Database,
  email: string,
  secret: string,
) {
  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  const code = String(100000 + ((random[0] ?? 0) % 900000));
  const now = new Date();
  await upsertRegistrationVerification(
    db,
    email,
    await digest(secret, email + ':' + code),
    new Date(now.getTime() + 15 * 60_000).toISOString(),
    now.toISOString(),
  );
  return code;
}

export async function registrationTokenValid(
  db: D1Database,
  email: string,
  token: string,
  secret: string,
) {
  if (!token) return false;
  const row = await findRegistrationVerificationToken(db, email);
  return Boolean(
    row?.token_hash &&
      Date.parse(row.expires_at) > Date.now() &&
      (await timingSafeEqual(row.token_hash, await digest(secret, token))),
  );
}

function requireRegistrationInput(body: { email?: string }, env: Env) {
  const email = (body.email ?? '').trim().toLowerCase();
  if (!validRegistrationEmail(email)) {
    throw new AppError(400, undefined, 'Informe um e-mail válido.');
  }
  if (!hasAuthSecret(env.AUTH_SECRET)) {
    throw new AppError(503, undefined, 'Cadastro temporariamente indisponível.');
  }
  return { email, authSecret: env.AUTH_SECRET!.trim() };
}

export async function requestRegistrationCode(
  body: AuthEmailInput,
  env: Env,
): Promise<{ success: true; message: string }> {
  const { email, authSecret } = requireRegistrationInput(body, env);
  if (await getUserByEmail(env.DB, email)) {
    throw new AppError(409, undefined, 'Este e-mail já está cadastrado. Acesse sua conta.');
  }
  // A espera entre envios é reservada antes de enviar: pedidos simultâneos mandam um e-mail só.
  const cooldown = await consumeRateLimit(env.DB, AUTH_RATE_LIMITS.REGISTER_EMAIL_COOLDOWN, email);
  if (!cooldown.allowed) {
    throw tooManyRequestsError(
      'Aguarde um minuto antes de solicitar outro código.',
      cooldown.retryAfterSeconds,
    );
  }
  const code = await createRegistrationVerification(env.DB, email, authSecret);
  const delivery = await sendVerificationEmail(env, email, code);
  if (!delivery.success) {
    await Promise.all([
      deleteRegistrationVerificationByEmail(env.DB, email),
      clearRateLimit(env.DB, AUTH_RATE_LIMITS.REGISTER_EMAIL_COOLDOWN, email),
    ]);
    throw new AppError(503, undefined, 'Não foi possível enviar o código agora. Tente novamente.');
  }
  return {
    success: true,
    message: 'Enviamos um código de 6 dígitos para seu e-mail.',
  };
}

export async function confirmRegistrationCode(
  body: RegistrationVerificationInput,
  env: Env,
): Promise<{ success: true; verificationToken: string }> {
  const { email, authSecret } = requireRegistrationInput(body, env);
  const code = (body.code ?? '').trim();
  if (!/^\d{6}$/.test(code)) {
    throw new AppError(400, undefined, 'Informe o código de 6 dígitos.');
  }
  // A tentativa é reservada antes de comparar o código, para o limite valer com pedidos simultâneos.
  const row = await reserveRegistrationVerificationAttempt(env.DB, email, maxCodeAttempts);
  if (!row) {
    const exists = await hasRegistrationVerificationForEmail(env.DB, email);
    throw exists
      ? new AppError(429, undefined, 'Muitas tentativas. Solicite outro código.')
      : new AppError(400, undefined, 'Código expirado. Solicite outro.');
  }
  if (Date.parse(row.expires_at) <= Date.now()) {
    throw new AppError(400, undefined, 'Código expirado. Solicite outro.');
  }
  if (!(await timingSafeEqual(row.code_hash, await digest(authSecret, email + ':' + code)))) {
    throw new AppError(400, undefined, 'Código inválido.');
  }
  const token = crypto.randomUUID();
  await saveRegistrationVerificationTokenHash(env.DB, email, await digest(authSecret, token));
  return { success: true, verificationToken: token };
}
