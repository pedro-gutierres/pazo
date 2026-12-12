import { createRequestLimiter } from '../shared/limited-fetch';
import { decryptEncryptedTenantTokenForEnv, getPrimaryMetaAppSecret } from '../account';
import type { Env } from '../shared/types';
import {
  claimIntegrationDelivery,
  deleteCompletedIntegrationDeliveriesBefore,
  failExpiredIntegrationDeliveries,
  findActiveWebhookForDelivery,
  findInstagramMetaDeliveryCredentials,
  findWhatsAppMetaDeliveryCredentials,
  finishIntegrationDelivery,
  hasValidDeliveryLease,
  listDueIntegrationDeliveryIds,
  type IntegrationDeliveryRecord,
} from './integration-deliveries-repo';
import {
  verifyWebhookDestination,
  WebhookDestinationError,
  type IntegrationFetch,
} from './webhook-destination';
import { log, logError } from '../shared/log';

const maxAttempts = 4;
const leaseMs = 60_000;
const maxAgeSeconds = 7 * 24 * 60 * 60;

type Delivery = IntegrationDeliveryRecord;

type MetaDeliveryData = {
  eventTime: number;
  valueCents?: number;
} & (
  | {
      channel?: 'whatsapp';
      clickId: string | null;
      clickTime: number | null;
      wabaId: string | null;
    }
  | { channel: 'instagram'; instagramAccountId: string; igSid: string }
);

interface Outcome {
  httpStatus?: number;
  errorCode?: string;
  excerpt?: string;
  retry?: boolean;
}

interface DrainOptions {
  tenantId?: string;
  deliveryId?: string;
  limit?: number;
  now?: number;
  request?: IntegrationFetch;
}

function failure(errorCode: string, excerpt: string, retry = false): Outcome {
  return { errorCode, excerpt, retry };
}

function recent(time: number | null, now: number) {
  return (
    typeof time === 'number' &&
    Number.isInteger(time) &&
    time > 0 &&
    time <= now &&
    now - time <= maxAgeSeconds
  );
}

export function normalizedTrackingPhone(phone: string | null) {
  if (!phone || !/^\+?[\d(). -]+$/.test(phone)) return null;
  const digits = phone.replace(/\D/g, '');
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

function hex(bytes: ArrayBuffer) {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const encoder = new TextEncoder();

export async function canSendInstagramCapi(env: Env, encryptedToken: string | null) {
  const appId = env.META_APP_ID?.trim();
  const appSecret = getPrimaryMetaAppSecret(env);
  const token = await decryptEncryptedTenantTokenForEnv(encryptedToken, env);
  const reject = (reason: string, error?: unknown) => {
    log('warn', 'INSTAGRAM_CAPI_PERMISSION_MISSING', {
      channel: 'instagram',
      details: { reason },
      ...(error === undefined ? {} : { error }),
    });
    return false;
  };
  if (!appId || !appSecret || !token) return reject('missing_credentials');
  const url = new URL(`https://graph.facebook.com/${env.GRAPH_VERSION || 'v26.0'}/debug_token`);
  url.searchParams.set('input_token', token);
  try {
    const response = await fetch(url.href, {
      headers: { authorization: `Bearer ${appId}|${appSecret}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return reject(`http_${response.status}`);
    const { data } = await response.json<{
      data?: {
        is_valid?: boolean;
        app_id?: string;
        scopes?: string[];
        granular_scopes?: { scope: string }[];
      };
    }>();
    if (data?.is_valid !== true) return reject('invalid_token');
    if (data.app_id !== appId) return reject('other_app');
    return data.scopes?.includes('instagram_manage_events') === true ||
      data.granular_scopes?.some(({ scope }) => scope === 'instagram_manage_events') === true
      ? true
      : reject('scope_not_granted');
  } catch (error) {
    return reject('request_failed', error);
  }
}

export async function buildMetaPayload(
  delivery: Pick<Delivery, 'event_name' | 'event_id'>,
  data: MetaDeliveryData,
  pageId: string | null,
  testCode: string | null,
  phone: string | null,
  now: number,
) {
  if (!recent(data.eventTime, now)) return { error: 'EVENT_EXPIRED' } as const;
  const userData: Record<string, string | string[]> = {};
  if (data.channel === 'instagram') {
    if (!/^\d{1,40}$/.test(data.instagramAccountId) || !/^\d{1,40}$/.test(data.igSid)) {
      return { error: 'META_IG_IDENTITY_MISSING' } as const;
    }
    // A Meta exige `ig_account_id`; o `instagram_business_account_id` da documentação é recusado (2804079).
    userData.ig_account_id = data.instagramAccountId;
    userData.ig_sid = data.igSid;
  } else {
    if (!data.wabaId) return { error: 'META_IDENTITY_MISSING' } as const;
    userData.whatsapp_business_account_id = data.wabaId;
    if (data.clickId && recent(data.clickTime, now)) {
      userData.ctwa_clid = data.clickId;
    } else {
      const digits = normalizedTrackingPhone(phone);
      if (!pageId || !digits)
        return { error: data.clickId ? 'CLICK_EXPIRED' : 'META_IDENTITY_MISSING' } as const;
      userData.page_id = pageId;
      userData.ph = [hex(await crypto.subtle.digest('SHA-256', encoder.encode(digits)))];
    }
  }
  const purchase = delivery.event_name === 'Purchase';
  if (purchase && (!Number.isSafeInteger(data.valueCents) || data.valueCents! <= 0)) {
    return { error: 'INVALID_PAYLOAD' } as const;
  }
  return {
    payload: {
      data: [
        {
          event_name: delivery.event_name,
          event_time: data.eventTime,
          event_id: delivery.event_id,
          action_source: 'business_messaging',
          messaging_channel: data.channel ?? 'whatsapp',
          user_data: userData,
          ...(purchase ? { custom_data: { currency: 'BRL', value: data.valueCents! / 100 } } : {}),
        },
      ],
      ...(testCode ? { test_event_code: testCode } : {}),
    },
  } as const;
}

export async function webhookSignature(secret: string, body: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return 'sha256=' + hex(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
}

async function responseText(response: Response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let remaining = 4096;
  try {
    while (remaining > 0) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.length;
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function safeExcerpt(value: string, sensitive: (string | null | undefined)[]) {
  for (const item of sensitive) if (item) value = value.replaceAll(item, '[oculto]');
  return (
    value
      .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [oculto]')
      .replace(
        /(["']?(?:access_token|secret|authorization|password)["']?\s*[:=]\s*)["']?[^\s"'&,;}]+/gi,
        '$1[oculto]',
      )
      // biome-ignore lint/suspicious/noControlCharactersInRegex: sanitização intencional de caracteres de controle ASCII em logs
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .trim()
      .slice(0, 400)
  );
}

function transientStatus(status: number) {
  return status === 408 || status === 429 || status >= 500;
}

const messages: Record<string, string> = {
  EVENT_EXPIRED: 'O evento ocorreu há mais de sete dias.',
  CLICK_EXPIRED: 'O clique expirou e o fallback por telefone está indisponível.',
  META_IDENTITY_MISSING: 'O evento exige um clique recente ou Page ID e telefone válidos.',
  META_IG_IDENTITY_MISSING: 'O evento exige uma conta do Instagram e uma conversa válidas.',
  INVALID_PAYLOAD: 'Os dados do evento são inválidos.',
};

async function sendMeta(
  env: Env,
  delivery: Delivery,
  request: IntegrationFetch,
  signal: AbortSignal,
  now: number,
  lease: string,
) {
  const data = JSON.parse(delivery.payload_json) as MetaDeliveryData;
  const instagram = data.channel === 'instagram';
  const cfg = instagram
    ? await findInstagramMetaDeliveryCredentials(
        env.DB,
        delivery,
        data.instagramAccountId,
        data.igSid,
      )
    : await findWhatsAppMetaDeliveryCredentials(env.DB, delivery);
  if (!cfg) return failure('DESTINATION_CHANGED', 'O destino Meta foi desativado ou alterado.');
  if (delivery.is_test && !cfg.meta_test_event_code)
    return failure('TEST_CODE_REQUIRED', 'Configure um código de teste da Meta.');
  const token = await decryptEncryptedTenantTokenForEnv(cfg.meta_access_token_enc, env);
  if (!token) return failure('CREDENTIAL_UNAVAILABLE', 'O token da Meta está indisponível.');
  if (data.channel !== 'instagram' && data.wabaId !== cfg.waba_id)
    return failure('DESTINATION_CHANGED', 'A conta WhatsApp foi alterada.');
  const result = await buildMetaPayload(
    delivery,
    data,
    cfg.meta_page_id,
    !instagram || delivery.is_test ? cfg.meta_test_event_code : null,
    cfg.contact_phone,
    Math.floor(now / 1000),
  );
  if (result.error) return failure(result.error, messages[result.error] ?? result.error);
  const valid = await hasValidDeliveryLease(env.DB, delivery.id, lease);
  if (!valid) return failure('DESTINATION_CHANGED', 'O destino Meta foi alterado antes do envio.');
  const version = env.GRAPH_VERSION || 'v26.0';
  const response = await request(
    `https://graph.facebook.com/${version}/${encodeURIComponent(delivery.target_id)}/events`,
    {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(result.payload),
      signal,
      redirect: 'manual',
    },
  );
  const text = await responseText(response);
  let metadata: {
    events_received?: number;
    error?: {
      code?: number;
      error_subcode?: number;
      is_transient?: boolean;
      message?: string;
      error_user_msg?: string;
    };
  } = {};
  try {
    metadata = JSON.parse(text) ?? {};
  } catch {}
  const { error, events_received: received } = metadata;
  if (response.ok && !error && typeof received === 'number' && received > 0) {
    return { httpStatus: response.status, excerpt: 'Eventos recebidos pela Meta: ' + received };
  }
  const detail = error && [error.code, error.error_subcode].filter(Number.isInteger).join('/');
  // A explicação para pessoas (error_user_msg) diz qual campo faltou; `message` é genérica.
  const message =
    typeof error?.error_user_msg === 'string'
      ? error.error_user_msg
      : typeof error?.message === 'string'
        ? error.message
        : 'A Meta não confirmou o recebimento do evento.';
  const userData = result.payload?.data[0].user_data;
  const excerpt = safeExcerpt((detail ? 'Meta ' + detail + ' — ' : '') + message, [
    token,
    data.channel === 'instagram' ? data.igSid : data.clickId,
    data.channel === 'instagram' ? data.instagramAccountId : null,
    cfg.contact_phone,
    cfg.meta_test_event_code,
    ...(userData?.ph ?? []),
  ]);
  return {
    httpStatus: response.status,
    errorCode: 'META_REJECTED',
    excerpt,
    retry: transientStatus(response.status) || error?.is_transient === true,
  };
}

async function sendWebhook(
  env: Env,
  delivery: Delivery,
  request: IntegrationFetch,
  signal: AbortSignal,
  lease: string,
) {
  const webhook = await findActiveWebhookForDelivery(env.DB, delivery);
  if (!webhook) return failure('DESTINATION_CHANGED', 'O webhook foi desativado ou removido.');
  const url = await verifyWebhookDestination(webhook.url, request, signal);
  const body = delivery.payload_json;
  const headers = new Headers({
    'content-type': 'application/json',
    'X-Pazo-Event': delivery.event_name,
    'X-Pazo-Delivery-Id': delivery.id,
  });
  let secret: string | null = null;
  if (webhook.secret_enc) {
    secret = await decryptEncryptedTenantTokenForEnv(webhook.secret_enc, env);
    if (!secret)
      return failure('CREDENTIAL_UNAVAILABLE', 'O segredo do webhook está indisponível.');
    headers.set('X-Pazo-Signature', await webhookSignature(secret, body));
  }
  const valid = await hasValidDeliveryLease(env.DB, delivery.id, lease);
  if (!valid) return failure('DESTINATION_CHANGED', 'O webhook mudou antes do envio.');
  const response = await request(url.href, {
    method: 'POST',
    headers,
    body,
    signal,
    redirect: 'manual',
  });
  const excerpt = safeExcerpt(await responseText(response), [
    secret,
    headers.get('X-Pazo-Signature'),
    webhook.url,
  ]);
  return {
    httpStatus: response.status,
    excerpt,
    ...(!response.ok
      ? {
          errorCode:
            response.status >= 300 && response.status < 400
              ? 'REDIRECT_BLOCKED'
              : 'WEBHOOK_REJECTED',
          retry: transientStatus(response.status),
        }
      : {}),
  };
}

async function processDelivery(
  env: Env,
  id: string,
  request: IntegrationFetch,
  options: DrainOptions,
) {
  const now = options.now ?? Date.now();
  const lease = crypto.randomUUID();
  const delivery = await claimIntegrationDelivery(env.DB, {
    id,
    leaseUntil: now + leaseMs,
    leaseToken: lease,
    now,
    directTest: Boolean(options.deliveryId),
    maxAttempts,
  });
  if (!delivery) return;

  let outcome: Outcome;
  const signal = AbortSignal.timeout(8000);
  try {
    outcome =
      delivery.kind === 'meta_capi'
        ? await sendMeta(env, delivery, request, signal, now, lease)
        : await sendWebhook(env, delivery, request, signal, lease);
  } catch (error) {
    outcome =
      error instanceof WebhookDestinationError
        ? failure(error.code, error.message, error.code === 'DNS_UNAVAILABLE')
        : failure(
            signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
            'A requisição não foi concluída.',
            true,
          );
  }

  const retry = Boolean(outcome.retry && !delivery.is_test && delivery.attempts < maxAttempts);
  const finished = options.now ?? Date.now();
  const status = retry ? 'pending' : outcome.errorCode ? 'failed' : 'sent';
  await finishIntegrationDelivery(env.DB, {
    id,
    leaseToken: lease,
    status,
    httpStatus: outcome.httpStatus ?? null,
    errorCode: outcome.errorCode ?? null,
    excerpt: outcome.excerpt || null,
    nextAttemptAt: retry ? finished + 60_000 * 2 ** (delivery.attempts - 1) : 0,
    completedAtIso: retry ? null : new Date(finished).toISOString(),
  });
}

export async function processIntegrationDeliveries(env: Env, options: DrainOptions = {}) {
  const now = options.now ?? Date.now();
  const limit = Math.min(options.limit ?? 15, 15);
  const request = options.request ?? createRequestLimiter().request;
  if (options.deliveryId) {
    await processDelivery(env, options.deliveryId, request, options);
    return;
  }
  await failExpiredIntegrationDeliveries(env.DB, {
    completedAtIso: new Date(now).toISOString(),
    now,
    maxAttempts,
    tenantId: options.tenantId ?? null,
    limit,
  });
  const results = await listDueIntegrationDeliveryIds(env.DB, now, options.tenantId ?? null, limit);

  for (let index = 0; index < results.length; index += 5) {
    const outcomes = await Promise.allSettled(
      results.slice(index, index + 5).map((row) => processDelivery(env, row.id, request, options)),
    );
    const rejected = outcomes.filter((result) => result.status === 'rejected');
    const firstRejected = rejected[0];
    if (firstRejected)
      logError('INTEGRATION_DELIVERIES_BATCH_FAILED', {
        tenant_id: options.tenantId,
        error: firstRejected.reason,
        details: { failed: rejected.length },
      });
  }
}

export function startIntegrationDeliveries(
  env: Env,
  ctx: ExecutionContext | undefined,
  tenantId?: string,
) {
  if (ctx)
    ctx.waitUntil(
      processIntegrationDeliveries(env, { tenantId, limit: 5 }).catch((error) => {
        logError('INTEGRATION_DELIVERIES_IMMEDIATE_FAILED', { tenant_id: tenantId, error });
      }),
    );
}

export async function purgeIntegrationDeliveries(db: D1Database, now = Date.now()) {
  const cutoff = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  await deleteCompletedIntegrationDeliveriesBefore(db, cutoff);
}
