import type { Env } from '../shared/types';
import { getUserByEmail } from '../db';
import { sendVerificationEmail } from './email';
import { hasAuthSecret } from './auth';
import { jsonResponse } from '../shared/http';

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
  const code = String(100000 + (random[0] % 900000));
  const now = new Date();
  await db
    .prepare(`INSERT INTO registration_verifications (email,code_hash,token_hash,expires_at,sent_at,attempts)
    VALUES (?1,?2,NULL,?3,?4,0)
    ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash,token_hash=NULL,
      expires_at=excluded.expires_at,sent_at=excluded.sent_at,attempts=0`)
    .bind(
      email,
      await digest(secret, email + ':' + code),
      new Date(now.getTime() + 15 * 60_000).toISOString(),
      now.toISOString(),
    )
    .run();
  return code;
}

export async function registrationTokenValid(
  db: D1Database,
  email: string,
  token: string,
  secret: string,
) {
  if (!token) return false;
  const row = await db
    .prepare('SELECT token_hash, expires_at FROM registration_verifications WHERE email = ?1')
    .bind(email)
    .first<{ token_hash: string | null; expires_at: string }>();
  return Boolean(
    row?.token_hash &&
      Date.parse(row.expires_at) > Date.now() &&
      row.token_hash === (await digest(secret, token)),
  );
}

export async function handleRegistrationVerification(request: Request, env: Env, pathname: string) {
  let body: { email?: string; code?: string };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Não foi possível ler os dados enviados.' }, 400);
  }
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!validRegistrationEmail(email))
    return jsonResponse({ error: 'Informe um e-mail válido.' }, 400);
  if (!hasAuthSecret(env.AUTH_SECRET))
    return jsonResponse({ error: 'Cadastro temporariamente indisponível.' }, 503);
  const authSecret = env.AUTH_SECRET!.trim();

  if (pathname === '/api/auth/register/code') {
    if (await getUserByEmail(env.DB, email))
      return jsonResponse({ error: 'Este e-mail já está cadastrado. Acesse sua conta.' }, 409);
    const previous = await env.DB.prepare(
      'SELECT sent_at FROM registration_verifications WHERE email = ?1',
    )
      .bind(email)
      .first<{ sent_at: string }>();
    if (previous && Date.now() - Date.parse(previous.sent_at) < 60_000) {
      return jsonResponse({ error: 'Aguarde um minuto antes de solicitar outro código.' }, 429);
    }
    const code = await createRegistrationVerification(env.DB, email, authSecret);
    const delivery = await sendVerificationEmail(env, email, code);
    if (!delivery.success) {
      await env.DB.prepare('DELETE FROM registration_verifications WHERE email = ?1')
        .bind(email)
        .run();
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

  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!/^\d{6}$/.test(code)) return jsonResponse({ error: 'Informe o código de 6 dígitos.' }, 400);
  const row = await env.DB.prepare(
    'SELECT code_hash, expires_at, attempts FROM registration_verifications WHERE email = ?1',
  )
    .bind(email)
    .first<{ code_hash: string; expires_at: string; attempts: number }>();
  if (!row || Date.parse(row.expires_at) <= Date.now())
    return jsonResponse({ error: 'Código expirado. Solicite outro.' }, 400);
  if (row.attempts >= 5)
    return jsonResponse({ error: 'Muitas tentativas. Solicite outro código.' }, 429);
  if (row.code_hash !== (await digest(authSecret, email + ':' + code))) {
    await env.DB.prepare(
      'UPDATE registration_verifications SET attempts = attempts + 1 WHERE email = ?1',
    )
      .bind(email)
      .run();
    return jsonResponse({ error: 'Código inválido.' }, 400);
  }
  const token = crypto.randomUUID();
  await env.DB.prepare('UPDATE registration_verifications SET token_hash = ?1 WHERE email = ?2')
    .bind(await digest(authSecret, token), email)
    .run();
  return jsonResponse({ success: true, verificationToken: token });
}
