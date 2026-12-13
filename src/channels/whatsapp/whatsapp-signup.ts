import {
  decryptEncryptedTenantTokenForEnv,
  encryptTenantTokenForEnv,
  getPrimaryMetaAppSecret,
  verifyPassword,
} from '../../account';
import { AppError } from '../../shared/errors';
import type { WhatsAppSignupInput, WhatsAppSignupStartInput } from './whatsapp-signup-contract';
import type { Env, Tenant } from '../../shared/types';
import {
  exchangeMetaOAuthCode,
  fetchMetaPhoneNumberInfo,
  inspectMetaWhatsAppToken,
  registerWhatsAppNumber,
  subscribeAppToWaba,
  wabaHasPhoneNumber,
} from './whatsapp';
import {
  listConnectedWhatsAppAccounts,
  loadWhatsAppAccountById,
  loadWhatsAppAccountByPhoneForTenant,
} from './whatsapp-accounts-repo';
import {
  claimSignupAttemptWaba,
  claimWhatsAppSignupAttempt,
  commitWhatsAppSignupConnection,
  consumeWhatsAppPinRevealAttempt,
  deleteWhatsAppSignupAttempt,
  findPendingRegistrationPin,
  findPendingWhatsAppSignupAttemptId,
  findStoredWhatsAppRegistrationPin,
  insertPendingRegistrationPin,
  isWhatsAppSignupAttemptBusy,
  markSignupAttemptRegistered,
  markSignupAttemptSubscribed,
  purgeExpiredSignupAttemptsForPhone,
  releaseWhatsAppSignupAttemptLease,
  saveWhatsAppSignupAttemptAuth,
  upsertWhatsAppSignupAttempt,
} from './whatsapp-signup-repo';

const hour = 3600_000;
const metaId = /^\d{1,32}$/;
const attemptId = /^[0-9a-f-]{36}$/;

export class WhatsAppSignupError extends AppError {
  declare readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(status, code, message);
  }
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
const identityMismatch = () =>
  new WhatsAppSignupError(
    'A Meta devolveu um número diferente do que você está reconectando. Para conectar outro número, adicione uma nova conexão.',
    409,
    'IDENTITY_MISMATCH',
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

export async function startWhatsAppSignup(
  env: Env,
  tenant: Tenant,
  userId: number,
  options?: WhatsAppSignupStartInput,
) {
  const intent = options?.intent ?? 'add';
  let targetAccountId: number | null = null;
  let expectedConnectionVersion: number | null = null;
  if (intent === 'reconnect') {
    if (!options?.channelAccountId) {
      throw new WhatsAppSignupError(
        'Escolha qual conexão do WhatsApp deseja reconectar.',
        400,
        'RECONNECT_TARGET_REQUIRED',
      );
    }
    const target = await loadWhatsAppAccountById(env.DB, tenant.id, options.channelAccountId);
    if (!target) {
      throw new WhatsAppSignupError(
        'Conexão do WhatsApp não encontrada.',
        404,
        'CONNECTION_NOT_FOUND',
      );
    }
    if (
      options.expectedConnectionVersion !== undefined &&
      target.generation !== options.expectedConnectionVersion
    ) {
      throw new WhatsAppSignupError(
        'Isso mudou em outra tela. Confira antes de continuar.',
        409,
        'CONNECTION_CONFLICT',
      );
    }
    targetAccountId = target.account_id;
    expectedConnectionVersion = target.generation;
  } else if (options?.channelAccountId !== undefined) {
    throw new WhatsAppSignupError(
      'Para reconectar um número existente, informe a ação de reconexão.',
      400,
      'INVALID_SIGNUP_INTENT',
    );
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  const created = await upsertWhatsAppSignupAttempt(env.DB, {
    id,
    tenantId: tenant.id,
    userId,
    intent,
    targetAccountId,
    expectedConnectionVersion,
    expiresAt: now + 30 * 60_000,
    now,
  });
  if (!created)
    throw new WhatsAppSignupError(
      'Já existe uma conexão em andamento. Use Continuar conexão.',
      409,
      'SIGNUP_IN_PROGRESS',
    );
  return id;
}

export function pendingWhatsAppSignup(env: Env, tenantId: string, userId: number) {
  return findPendingWhatsAppSignupAttemptId(env.DB, tenantId, userId, Date.now());
}

function signupPayload(body: WhatsAppSignupInput) {
  const {
    code,
    phone_number_id: phone,
    messaging_account_ids: accounts,
    is_on_biz_app: coexistence,
  } = body;
  if (
    !code?.trim() ||
    code.length > 4096 ||
    !phone ||
    !metaId.test(phone) ||
    coexistence === undefined ||
    !accounts ||
    accounts.length < 1 ||
    accounts.length > 10 ||
    !accounts.every((id) => metaId.test(id))
  ) {
    throw new WhatsAppSignupError(
      'A Meta não confirmou o número selecionado. Abra a janela e tente novamente.',
      400,
      'INVALID_META_SESSION',
    );
  }
  return { code: code.trim(), phone, accounts: [...new Set(accounts)], coexistence };
}

function randomPin() {
  const random = new Uint32Array(1);
  let value = 0;
  do {
    crypto.getRandomValues(random);
    value = random[0] ?? 0;
  } while (value >= 4_294_000_000);
  return String(value % 1_000_000).padStart(6, '0');
}

export async function finishWhatsAppSignup(
  env: Env,
  tenant: Tenant,
  userId: number,
  body: WhatsAppSignupInput,
) {
  if (body.attempt_id === undefined || !attemptId.test(body.attempt_id)) throw expired();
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
  const attempt = await claimWhatsAppSignupAttempt(env.DB, {
    attemptId: body.attempt_id,
    tenantId: tenant.id,
    userId,
    now,
    leaseUntil: now + 180_000,
    leaseToken: lease,
  });
  if (!attempt) {
    const busy = await isWhatsAppSignupAttemptBusy(env.DB, body.attempt_id, tenant.id, userId, now);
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
      if (attempt.intent === 'reconnect') {
        if (!attempt.target_account_id) throw expired();
        const target = await loadWhatsAppAccountById(env.DB, tenant.id, attempt.target_account_id);
        if (!target || target.generation !== attempt.expected_connection_version) throw expired();
        if (target.phone_number_id !== payload.phone) throw identityMismatch();
      }
      if (payload.coexistence && (!env.WA_IMPORT || !env.MEDIA_BUCKET)) {
        throw retry('A Coexistência está temporariamente indisponível.', 'COEXISTENCE_UNAVAILABLE');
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
      const saved = await saveWhatsAppSignupAttemptAuth(env.DB, {
        attemptId: attempt.id,
        leaseToken: lease,
        tokenEnc: encrypted,
        phoneNumberId: payload.phone,
        messagingAccountIdsJson: JSON.stringify(payload.accounts),
        isOnBizApp: Number(payload.coexistence),
        expiresAt: now + hour,
      });
      if (!saved) throw expired();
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
    if (attempt.intent === 'reconnect') {
      if (!attempt.target_account_id) throw expired();
      const target = await loadWhatsAppAccountById(env.DB, tenant.id, attempt.target_account_id);
      if (!target || target.generation !== attempt.expected_connection_version) throw expired();
      if (target.phone_number_id !== phone) throw identityMismatch();
    }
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
    const singleAccount = accounts.length === 1 ? accounts[0] : undefined;
    if (!singleAccount) {
      throw new WhatsAppSignupError(
        'A Meta não confirmou uma única conta autorizada para este número.',
        422,
        'NUMBER_ACCOUNT_MISMATCH',
      );
    }

    const waba = singleAccount.id;
    const info = await fetchMetaPhoneNumberInfo(apiEnv, token, phone, true);
    if (info.id !== phone || (!coexistence && info.is_on_biz_app === true)) {
      throw new WhatsAppSignupError(
        'A Meta retornou um tipo de conexão diferente do autorizado.',
        422,
        'NUMBER_MODE_MISMATCH',
      );
    }
    await purgeExpiredSignupAttemptsForPhone(env.DB, phone, now);
    const claimed = await claimSignupAttemptWaba(env.DB, {
      attemptId: attempt.id,
      leaseToken: lease,
      wabaId: waba,
      phoneNumberId: phone,
      tenantId: tenant.id,
    });
    if (!claimed) throw conflict();

    if (!attempt.subscribed) {
      const result = await subscribeAppToWaba(apiEnv, token, waba);
      if (!result.ok || result.data?.success !== true)
        throw retry(
          'A Meta não confirmou o webhook. Use Continuar conexão para tentar novamente.',
          'META_SUBSCRIPTION_FAILED',
        );
      await markSignupAttemptSubscribed(env.DB, attempt.id, lease);
    }

    const existing = await loadWhatsAppAccountByPhoneForTenant(env.DB, tenant.id, phone);
    const confirmedRegistration = info.platform_type === 'CLOUD_API' && info.status === 'CONNECTED';
    if (coexistence && (info.is_on_biz_app !== true || info.platform_type !== 'CLOUD_API')) {
      throw retry(
        'A Meta ainda está confirmando a Coexistência. Use Continuar conexão.',
        'COEXISTENCE_PENDING',
      );
    }
    const pendingPin = () => findPendingRegistrationPin(env.DB, tenant.id, phone);
    let pinEnc: string | null = null;
    if (!coexistence) {
      if (existing?.status === 'connected') pinEnc = existing.registration_pin_enc || null;
      if (!pinEnc) pinEnc = await pendingPin();
    }
    if (!coexistence && !attempt.registered && !confirmedRegistration) {
      if (!pinEnc) {
        await insertPendingRegistrationPin(env.DB, {
          tenantId: tenant.id,
          phoneNumberId: phone,
          pinEnc: await encryptTenantTokenForEnv(randomPin(), env),
          attemptId: attempt.id,
          leaseToken: lease,
        });
        pinEnc = await pendingPin();
      }
      const pin = await decryptEncryptedTenantTokenForEnv(pinEnc, env);
      if (!pin)
        throw retry(
          'O PIN de registro não está disponível. Entre em contato com o suporte.',
          'PIN_UNAVAILABLE',
        );
      const result = await registerWhatsAppNumber(apiEnv, token, phone, pin);
      if (!result.ok || result.data?.success !== true) {
        throw retry(
          'A Meta não confirmou o registro do número. Use Continuar conexão para tentar novamente.',
          'META_REGISTRATION_FAILED',
        );
      }
      await markSignupAttemptRegistered(env.DB, attempt.id, lease);
    }

    const connectedAt = Date.now();
    const sameConnection = Boolean(
      existing &&
        existing.status === 'connected' &&
        existing.waba_id === waba &&
        existing.connection_mode === (coexistence ? 'coexistence' : 'cloud') &&
        existing.health_status !== 'disconnected',
    );
    const previousVersion = existing ? existing.generation : null;
    const generation = existing
      ? existing.generation + Number(attempt.intent === 'reconnect' || !sameConnection)
      : 1;
    const committed = await commitWhatsAppSignupConnection(env.DB, {
      tenantId: tenant.id,
      phoneNumberId: phone,
      wabaId: waba,
      tokenEnc: attempt.token_enc,
      displayPhone: info.display_phone_number ?? null,
      verifiedName: info.verified_name ?? null,
      connectionMode: coexistence ? 'coexistence' : 'cloud',
      pinEnc,
      generation,
      connectedAtIso: new Date(connectedAt).toISOString(),
      expectedAccountId: existing?.account_id ?? null,
      expectedPreviousVersion: previousVersion,
      attemptId: attempt.id,
      leaseToken: lease,
      connectedAtMs: connectedAt,
      coexistence,
      userId,
      syncDeadlineMs: connectedAt + 24 * hour,
    });
    if (!committed) throw expired();
    return generation;
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
      await deleteWhatsAppSignupAttempt(env.DB, attempt.id, lease);
      throw conflict();
    }
    if (error instanceof WhatsAppSignupError && error.status < 500) {
      await deleteWhatsAppSignupAttempt(env.DB, attempt.id, lease);
    }
    throw error;
  } finally {
    await releaseWhatsAppSignupAttemptLease(env.DB, attempt.id, lease);
  }
}

export async function revealWhatsAppPin(
  env: Env,
  tenant: Tenant,
  user: { id: number; password_hash: string },
  password: string | undefined,
  channelAccountId?: number,
) {
  if (tenant.owner_user_id !== user.id)
    throw new WhatsAppSignupError(
      'Somente o titular pode consultar o PIN.',
      403,
      'PIN_OWNER_REQUIRED',
    );
  let targetAccount = channelAccountId
    ? await loadWhatsAppAccountById(env.DB, tenant.id, channelAccountId)
    : null;
  if (channelAccountId && targetAccount?.status !== 'connected') {
    throw new WhatsAppSignupError('Conexão do WhatsApp não encontrada.', 404, 'PIN_NOT_FOUND');
  }
  if (!targetAccount) {
    const connected = await listConnectedWhatsAppAccounts(env.DB, tenant.id);
    if (connected.length > 1) {
      throw new WhatsAppSignupError(
        'Escolha qual número do WhatsApp deseja consultar o PIN.',
        400,
        'CONNECTION_ID_REQUIRED',
      );
    }
    const only = connected[0];
    if (only) targetAccount = { ...only, status: 'connected' };
  }
  if (!targetAccount?.registration_pin_enc)
    throw new WhatsAppSignupError(
      'Este número não tem um PIN gerado pelo Pazo.',
      404,
      'PIN_NOT_FOUND',
    );
  if (!password || password.length > 128) {
    throw new WhatsAppSignupError('Informe a senha atual.', 400, 'PASSWORD_REQUIRED');
  }
  const now = Date.now();
  const allowed = await consumeWhatsAppPinRevealAttempt(env.DB, user.id, now, now - 15 * 60_000);
  if (!allowed)
    throw new WhatsAppSignupError(
      'Muitas tentativas. Tente novamente em 15 minutos.',
      429,
      'PIN_RATE_LIMIT',
    );
  if (!(await verifyPassword(password, user.password_hash))) {
    throw new WhatsAppSignupError('Senha atual incorreta.', 403, 'WRONG_PASSWORD');
  }
  const stored = await findStoredWhatsAppRegistrationPin(
    env.DB,
    tenant.id,
    user.id,
    targetAccount.account_id,
    targetAccount.generation,
    targetAccount.phone_number_id,
  );
  const pin = await decryptEncryptedTenantTokenForEnv(stored, env);
  if (!pin)
    throw new WhatsAppSignupError(
      'O PIN não está disponível para esta conexão.',
      404,
      'PIN_NOT_FOUND',
    );
  return pin;
}
