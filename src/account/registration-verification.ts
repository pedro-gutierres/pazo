import type { Env } from '../shared/types';
import { getUserByEmail } from './users-repo';
import { sendVerificationEmail } from '../shared/email';
import { hasAuthSecret } from './auth';
import type { RegistrationVerificationInput } from './auth-contract';
import { jsonResponse, timingSafeEqual } from '../shared/http';
import {
  AUTH_RATE_LIMITS,
  clearRateLimit,
  consumeRateLimit,
  tooManyRequestsResponse,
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

export async function handleRegistrationVerification(
  body: RegistrationVerificationInput,
  env: Env,
  pathname: string,
) {
  const email = (body.email ?? '').trim().toLowerCase();
  if (!validRegistrationEmail(email))
    return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
  if (!hasAuthSecret(env.AUTH_SECRET))
    return jsonResponse({ error: 'Cadastro temporariamente indisponível.' }, 503);
  const authSecret = env.AUTH_SECRET!.trim();

  if (pathname === '/api/auth/register/code') {
    if (await getUserByEmail(env.DB, email))
      return jsonResponse({ error: 'Este e-mail já está cadastrado. Acesse sua conta.' }, 409);
    // A espera entre envios é reservada antes de enviar: pedidos simultâneos mandam um e-mail só.
    const cooldown = await consumeRateLimit(
      env.DB,
      AUTH_RATE_LIMITS.REGISTER_EMAIL_COOLDOWN,
      email,
    );
    if (!cooldown.allowed)
      return tooManyRequestsResponse(
        'Aguarde um minuto antes de solicitar outro código.',
        cooldown.retryAfterSeconds,
      );
    const code = await createRegistrationVerification(env.DB, email, authSecret);
    const delivery = await sendVerificationEmail(env, email, code);
    if (!delivery.success) {
      await Promise.all([
        deleteRegistrationVerificationByEmail(env.DB, email),
        clearRateLimit(env.DB, AUTH_RATE_LIMITS.REGISTER_EMAIL_COOLDOWN, email),
      ]);
      return jsonResponse(
        { error: 'Não foi possível enviar o código agora. Tente novamente.' },
        503,
      );
    }
    return jsonResponse({
      success: true,
      message: 'Enviamos um código de 6 dígitos para seu e-mail.',
    });
  }

  const code = (body.code ?? '').trim();
  if (!/^\d{6}$/.test(code)) return jsonResponse({ error: 'Informe o código de 6 dígitos.' }, 400);
  // A tentativa é reservada antes de comparar o código, para o limite valer com pedidos simultâneos.
  const row = await reserveRegistrationVerificationAttempt(env.DB, email, maxCodeAttempts);
  if (!row) {
    const exists = await hasRegistrationVerificationForEmail(env.DB, email);
    return exists
      ? jsonResponse({ error: 'Muitas tentativas. Solicite outro código.' }, 429)
      : jsonResponse({ error: 'Código expirado. Solicite outro.' }, 400);
  }
  if (Date.parse(row.expires_at) <= Date.now())
    return jsonResponse({ error: 'Código expirado. Solicite outro.' }, 400);
  if (!(await timingSafeEqual(row.code_hash, await digest(authSecret, email + ':' + code))))
    return jsonResponse({ error: 'Código inválido.' }, 400);
  const token = crypto.randomUUID();
  await saveRegistrationVerificationTokenHash(env.DB, email, await digest(authSecret, token));
  return jsonResponse({ success: true, verificationToken: token });
}
