import {
  decryptEncryptedTenantTokenForEnv,
  encryptTenantTokenForEnv,
  getPrimaryMetaAppSecret,
  verifyPassword,
} from '../../account/auth';
import type { Env, Tenant } from '../../shared/types';
import {
  exchangeMetaOAuthCode,
  fetchMetaPhoneNumberInfo,
  inspectMetaWhatsAppToken,
  registerWhatsAppNumber,
  subscribeAppToWaba,
  wabaHasPhoneNumber,
} from './whatsapp';

const hour = 3600_000;
const metaId = /^\d{1,32}$/;
const attemptId = /^[0-9a-f-]{36}$/;

export class WhatsAppSignupError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

interface Attempt {
  id: string;
  generation: number;
  token_enc: string | null;
  messaging_account_ids: string | null;
  phone_number_id: string | null;
  waba_id: string | null;
  is_on_biz_app: number | null;
  subscribed: number;
  registered: number;
}

const expired = () =>
  new WhatsAppSignupError(
    'Abra a janela da Meta para iniciar uma nova conexão.',
    409,
    'SIGNUP_EXPIRED',
  );
const conflict = () =>
  new WhatsAppSignupError(
    'Este número já está vinculado ou em conexão com outro negócio.',
    409,
    'NUMBER_IN_USE',
  );
const retry = (message: string, code: string) => new WhatsAppSignupError(message, 503, code);

export function whatsappSignupEnabled(env: Env, tenantId: string) {
  const pilots = env.WA_SIGNUP_WORKSPACES?.trim();
  return (
    !pilots ||
    pilots
      .split(',')
      .map((id) => id.trim())
      .includes(tenantId)
  );
}

export async function startWhatsAppSignup(env: Env, tenant: Tenant, userId: number) {
  const id = crypto.randomUUID();
  const now = Date.now();
  const result =
    await env.DB.prepare(`INSERT INTO whatsapp_signup_attempts(id,tenant_id,user_id,generation,expires_at)
    SELECT ?1,id,?3,wa_connection_generation,?4 FROM tenants WHERE id=?2 AND active=1
    ON CONFLICT(tenant_id) DO UPDATE SET id=excluded.id,user_id=excluded.user_id,generation=excluded.generation,
      expires_at=excluded.expires_at,lease_until=0,lease_token=NULL,token_enc=NULL,messaging_account_ids=NULL,
      phone_number_id=NULL,waba_id=NULL,is_on_biz_app=NULL,subscribed=0,registered=0
    WHERE whatsapp_signup_attempts.lease_until<=?5 AND (whatsapp_signup_attempts.token_enc IS NULL OR
      whatsapp_signup_attempts.expires_at<=?5 OR whatsapp_signup_attempts.generation<>excluded.generation)`)
      .bind(id, tenant.id, userId, now + 30 * 60_000, now)
      .run();
  if (!result.meta.changes)
    throw new WhatsAppSignupError(
      'Já existe uma conexão em andamento. Use Continuar conexão.',
      409,
      'SIGNUP_IN_PROGRESS',
    );
  return id;
}

export function pendingWhatsAppSignup(env: Env, tenantId: string, userId: number) {
  return env.DB.prepare(`SELECT a.id FROM whatsapp_signup_attempts a JOIN tenants t ON t.id=a.tenant_id
    WHERE a.tenant_id=?1 AND a.user_id=?2 AND a.expires_at>?3 AND a.generation=t.wa_connection_generation
      AND a.token_enc IS NOT NULL`)
    .bind(tenantId, userId, Date.now())
    .first<string>('id');
}

function signupPayload(body: Record<string, unknown>) {
  const code = body.code;
  const phone = body.phone_number_id;
  const accounts = body.messaging_account_ids;
  const coexistence = body.is_on_biz_app;
  if (
    typeof code !== 'string' ||
    !code.trim() ||
    code.length > 4096 ||
    typeof phone !== 'string' ||
    !metaId.test(phone) ||
    typeof coexistence !== 'boolean' ||
    !Array.isArray(accounts) ||
    accounts.length < 1 ||
    accounts.length > 10 ||
    !accounts.every((id) => typeof id === 'string' && metaId.test(id))
  ) {
    throw new WhatsAppSignupError(
      'A Meta não confirmou o número selecionado. Abra a janela e tente novamente.',
      400,
      'INVALID_META_SESSION',
    );
  }
  return { code: code.trim(), phone, accounts: [...new Set<string>(accounts)], coexistence };
}

function randomPin() {
  const random = new Uint32Array(1);
  do {
    crypto.getRandomValues(random);
  } while (random[0] >= 4_294_000_000);
  return String(random[0] % 1_000_000).padStart(6, '0');
}

export async function finishWhatsAppSignup(
  env: Env,
  tenant: Tenant,
  userId: number,
  body: Record<string, unknown>,
) {
  if (typeof body.attempt_id !== 'string' || !attemptId.test(body.attempt_id)) throw expired();
  const appId = env.META_APP_ID?.trim();
  const secret = getPrimaryMetaAppSecret(env);
  if (
    !appId ||
    !secret ||
    !env.META_EMBEDDED_CONFIG_ID?.trim() ||
    !whatsappSignupEnabled(env, tenant.id)
  ) {
    throw retry('A conexão com a Meta está indisponível neste ambiente.', 'SIGNUP_UNAVAILABLE');
  }

  const now = Date.now();
  const apiEnv = { ...env, GRAPH_VERSION: 'v27.0' };
  const lease = crypto.randomUUID();
  const attempt =
    await env.DB.prepare(`UPDATE whatsapp_signup_attempts SET lease_until=?5,lease_token=?6
    WHERE id=?1 AND tenant_id=?2 AND user_id=?3 AND expires_at>?4 AND lease_until<=?4
      AND generation=(SELECT wa_connection_generation FROM tenants WHERE id=?2 AND active=1)
    RETURNING *`)
      .bind(body.attempt_id, tenant.id, userId, now, now + 180_000, lease)
      .first<Attempt>();
  if (!attempt) {
    const busy = await env.DB.prepare(`SELECT 1 AS busy FROM whatsapp_signup_attempts
      WHERE id=?1 AND tenant_id=?2 AND user_id=?3 AND expires_at>?4 AND lease_until>?4`)
      .bind(body.attempt_id, tenant.id, userId, now)
      .first();
    if (busy)
      throw new WhatsAppSignupError(
        'A conexão está em andamento. Aguarde e tente continuar.',
        409,
        'SIGNUP_IN_PROGRESS',
      );
    throw expired();
  }

  try {
    let token: string | null;
    if (!attempt.token_enc) {
      const payload = signupPayload(body);
      if (payload.coexistence && (!env.WA_IMPORT || !env.MEDIA_BUCKET)) {
        throw retry(
          'A conexão junto com o app WhatsApp Business está temporariamente indisponível.',
          'COEXISTENCE_UNAVAILABLE',
        );
      }
      try {
        token = await exchangeMetaOAuthCode(apiEnv, appId, secret, payload.code);
      } catch {
        throw new WhatsAppSignupError(
          'A autorização da Meta expirou ou falhou. Abra uma nova conexão.',
          422,
          'META_AUTHORIZATION_FAILED',
        );
      }
      const encrypted = await encryptTenantTokenForEnv(token, env);
      const saved =
        await env.DB.prepare(`UPDATE whatsapp_signup_attempts SET token_enc=?3,phone_number_id=?4,
        messaging_account_ids=?5,is_on_biz_app=?6,expires_at=?7 WHERE id=?1 AND lease_token=?2`)
          .bind(
            attempt.id,
            lease,
            encrypted,
            payload.phone,
            JSON.stringify(payload.accounts),
            Number(payload.coexistence),
            now + hour,
          )
          .run();
      if (!saved.meta.changes) throw expired();
      attempt.token_enc = encrypted;
      attempt.phone_number_id = payload.phone;
      attempt.messaging_account_ids = JSON.stringify(payload.accounts);
      attempt.is_on_biz_app = Number(payload.coexistence);
    } else {
      token = await decryptEncryptedTenantTokenForEnv(attempt.token_enc, env);
    }
    if (!token || !attempt.phone_number_id || !attempt.messaging_account_ids) throw expired();

    const phone = attempt.phone_number_id;
    const coexistence = attempt.is_on_biz_app === 1;
    const checkedAccounts = await inspectMetaWhatsAppToken(apiEnv, appId, secret, token);
    if (!checkedAccounts)
      throw new WhatsAppSignupError(
        'A autorização não contém as permissões necessárias do WhatsApp.',
        422,
        'INVALID_META_GRANT',
      );
    const requested = JSON.parse(attempt.messaging_account_ids) as string[];
    const candidates = checkedAccounts.length
      ? requested.filter((id) => checkedAccounts.includes(id))
      : requested;
    const memberships = await Promise.all(
      candidates.map(async (id) => ({
        id,
        matches: await wabaHasPhoneNumber(apiEnv, token, id, phone),
      })),
    );
    const accounts = memberships.filter((item) => item.matches);
    if (accounts.length !== 1) {
      throw new WhatsAppSignupError(
        'A Meta não confirmou uma única conta autorizada para este número.',
        422,
        'NUMBER_ACCOUNT_MISMATCH',
      );
    }

    const waba = accounts[0].id;
    const info = await fetchMetaPhoneNumberInfo(apiEnv, token, phone, true);
    if (info.id !== phone || (!coexistence && info.is_on_biz_app === true)) {
      throw new WhatsAppSignupError(
        'A Meta retornou um tipo de conexão diferente do autorizado.',
        422,
        'NUMBER_MODE_MISMATCH',
      );
    }
    await env.DB.prepare(
      'DELETE FROM whatsapp_signup_attempts WHERE phone_number_id=?1 AND expires_at<=?2 AND lease_until<=?2',
    )
      .bind(phone, now)
      .run();
    const claimed = await env.DB.prepare(`UPDATE whatsapp_signup_attempts SET waba_id=?3
      WHERE id=?1 AND lease_token=?2 AND NOT EXISTS(SELECT 1 FROM tenants WHERE phone_number_id=?4 AND id<>?5)`)
      .bind(attempt.id, lease, waba, phone, tenant.id)
      .run();
    if (!claimed.meta.changes) throw conflict();

    if (!attempt.subscribed) {
      const result = await subscribeAppToWaba(apiEnv, token, waba);
      if (!result.ok || result.data?.success !== true)
        throw retry(
          'A Meta não confirmou o webhook. Use Continuar conexão para tentar novamente.',
          'META_SUBSCRIPTION_FAILED',
        );
      await env.DB.prepare(
        'UPDATE whatsapp_signup_attempts SET subscribed=1 WHERE id=?1 AND lease_token=?2',
      )
        .bind(attempt.id, lease)
        .run();
    }

    const existingNumber = tenant.phone_number_id === phone;
    const confirmedRegistration = info.platform_type === 'CLOUD_API' && info.status === 'CONNECTED';
    if (coexistence && (info.is_on_biz_app !== true || info.platform_type !== 'CLOUD_API')) {
      throw retry(
        'A Meta ainda está confirmando a conexão com o app WhatsApp Business. Use Continuar conexão.',
        'COEXISTENCE_PENDING',
      );
    }
    const pendingPin = () =>
      env.DB.prepare(
        'SELECT pin_enc FROM whatsapp_registration_pins WHERE tenant_id=?1 AND phone_number_id=?2',
      )
        .bind(tenant.id, phone)
        .first<string>('pin_enc');
    let pinEnc: string | null = null;
    if (!coexistence) {
      if (existingNumber) pinEnc = tenant.wa_registration_pin_enc || null;
      if (!pinEnc) pinEnc = await pendingPin();
    }
    if (!coexistence && !attempt.registered && !confirmedRegistration) {
      if (!pinEnc) {
        await env.DB.prepare(`INSERT OR IGNORE INTO whatsapp_registration_pins(tenant_id,phone_number_id,pin_enc)
          SELECT ?1,?2,?3 FROM whatsapp_signup_attempts WHERE id=?4 AND lease_token=?5`)
          .bind(
            tenant.id,
            phone,
            await encryptTenantTokenForEnv(randomPin(), env),
            attempt.id,
            lease,
          )
          .run();
        pinEnc = await pendingPin();
      }
      const pin = await decryptEncryptedTenantTokenForEnv(pinEnc, env);
      if (!pin)
        throw retry(
          'O código de segurança (PIN) não está disponível. Entre em contato com o suporte.',
          'PIN_UNAVAILABLE',
        );
      const result = await registerWhatsAppNumber(apiEnv, token, phone, pin);
      if (!result.ok || result.data?.success !== true) {
        throw retry(
          'A Meta não confirmou o registro do número. Use Continuar conexão para tentar novamente.',
          'META_REGISTRATION_FAILED',
        );
      }
      await env.DB.prepare(
        'UPDATE whatsapp_signup_attempts SET registered=1 WHERE id=?1 AND lease_token=?2',
      )
        .bind(attempt.id, lease)
        .run();
    }

    const connectedAt = Date.now();
    const sameConnection =
      existingNumber &&
      tenant.waba_id === waba &&
      tenant.wa_connection_mode === (coexistence ? 'coexistence' : 'cloud') &&
      tenant.wa_health_status !== 'disconnected';
    const generation = attempt.generation + Number(!sameConnection);
    const commit =
      env.DB.prepare(`UPDATE tenants SET phone_number_id=?2,waba_id=?3,access_token_enc=?4,
      wa_display_phone=?5,wa_verified_name=?6,wa_connection_mode=?7,wa_registration_pin_enc=?8,
      wa_connection_generation=?9,wa_connected_at=CASE WHEN wa_connection_generation=?9 THEN COALESCE(wa_connected_at,?10) ELSE ?10 END,whatsapp_diagnosed_at=?10,wa_health_status='connected',
      wa_health_error=NULL,wa_health_updated_at=?10,wa_health_failures=0,wa_alert_sent_at=NULL
      WHERE id=?1 AND active=1 AND wa_connection_generation=?11
        AND EXISTS(SELECT 1 FROM whatsapp_signup_attempts WHERE id=?12 AND lease_token=?13 AND lease_until>?14)`).bind(
        tenant.id,
        phone,
        waba,
        attempt.token_enc,
        info.display_phone_number ?? null,
        info.verified_name ?? null,
        coexistence ? 'coexistence' : 'cloud',
        pinEnc,
        generation,
        new Date(connectedAt).toISOString(),
        attempt.generation,
        attempt.id,
        lease,
        connectedAt,
      );
    const ops = [commit];
    if (coexistence) {
      ops.push(
        env.DB.prepare(`INSERT OR IGNORE INTO whatsapp_sync(tenant_id,generation,kind,requested_by,deadline,updated_at)
        SELECT ?1,?2,kind,?3,?4,?5 FROM (SELECT 'smb_app_state_sync' AS kind UNION ALL SELECT 'history')
        WHERE changes()=1`).bind(
          tenant.id,
          generation,
          userId,
          connectedAt + 24 * hour,
          connectedAt,
        ),
      );
    }
    ops.push(
      env.DB.prepare(`DELETE FROM whatsapp_registration_pins WHERE tenant_id=?1 AND phone_number_id=?2
      AND EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND phone_number_id=?2 AND wa_connection_generation=?3
        AND access_token_enc=?4)`).bind(tenant.id, phone, generation, attempt.token_enc),
    );
    ops.push(
      env.DB.prepare('DELETE FROM whatsapp_signup_attempts WHERE id=?1 AND lease_token=?2').bind(
        attempt.id,
        lease,
      ),
    );
    const [result] = await env.DB.batch(ops);
    if (!result.meta.changes) throw expired();
    return generation;
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
      await env.DB.prepare('DELETE FROM whatsapp_signup_attempts WHERE id=?1 AND lease_token=?2')
        .bind(attempt.id, lease)
        .run();
      throw conflict();
    }
    if (error instanceof WhatsAppSignupError && error.status < 500) {
      await env.DB.prepare('DELETE FROM whatsapp_signup_attempts WHERE id=?1 AND lease_token=?2')
        .bind(attempt.id, lease)
        .run();
    }
    throw error;
  } finally {
    await env.DB.prepare(
      'UPDATE whatsapp_signup_attempts SET lease_until=0,lease_token=NULL WHERE id=?1 AND lease_token=?2',
    )
      .bind(attempt.id, lease)
      .run();
  }
}

export async function revealWhatsAppPin(
  env: Env,
  tenant: Tenant,
  user: { id: number; password_hash: string },
  password: unknown,
) {
  if (tenant.owner_user_id !== user.id)
    throw new WhatsAppSignupError(
      'Somente o titular pode consultar o código de segurança (PIN).',
      403,
      'PIN_OWNER_REQUIRED',
    );
  if (!tenant.wa_registration_pin_enc)
    throw new WhatsAppSignupError(
      'Este número não tem um código de segurança (PIN) gerado pelo Pazo.',
      404,
      'PIN_NOT_FOUND',
    );
  if (typeof password !== 'string' || !password || password.length > 128) {
    throw new WhatsAppSignupError('Informe a senha atual.', 400, 'PASSWORD_REQUIRED');
  }
  const now = Date.now();
  const attempt =
    await env.DB.prepare(`INSERT INTO whatsapp_pin_limits(user_id,window_start,attempts) VALUES(?1,?2,1)
    ON CONFLICT(user_id) DO UPDATE SET window_start=CASE WHEN window_start<=?3 THEN ?2 ELSE window_start END,
      attempts=CASE WHEN window_start<=?3 THEN 1 ELSE attempts+1 END
    WHERE window_start<=?3 OR attempts<5 RETURNING user_id`)
      .bind(user.id, now, now - 15 * 60_000)
      .first();
  if (!attempt)
    throw new WhatsAppSignupError(
      'Muitas tentativas. Tente novamente em 15 minutos.',
      429,
      'PIN_RATE_LIMIT',
    );
  if (!(await verifyPassword(password, user.password_hash))) {
    throw new WhatsAppSignupError('Senha atual incorreta.', 403, 'WRONG_PASSWORD');
  }
  const stored =
    await env.DB.prepare(`SELECT wa_registration_pin_enc FROM tenants WHERE id=?1 AND owner_user_id=?2
    AND wa_connection_generation=?3 AND phone_number_id=?4`)
      .bind(tenant.id, user.id, tenant.wa_connection_generation ?? 0, tenant.phone_number_id)
      .first<string>('wa_registration_pin_enc');
  const pin = await decryptEncryptedTenantTokenForEnv(stored, env);
  if (!pin)
    throw new WhatsAppSignupError(
      'O código de segurança (PIN) não está disponível para esta conexão.',
      404,
      'PIN_NOT_FOUND',
    );
  return pin;
}
