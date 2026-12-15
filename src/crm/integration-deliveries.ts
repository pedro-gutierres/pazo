import { isSupportedChannel, parseRequiredChannel } from '../channels';
import { createRequestLimiter } from '../shared/limited-fetch';
import { decryptEncryptedTenantTokenForEnv, resolveTenantAccessToken } from '../account';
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
  type MetaDeliveryCredentials,
} from './integration-deliveries-repo';
import { graphErrorText, graphUrl, requestChannelDataset } from './meta-dataset';
import { saveChannelDataset } from './tracking-settings-repo';
import {
  verifyWebhookDestination,
  WebhookDestinationError,
  type IntegrationFetch,
} from './webhook-destination';
import { logError } from '../shared/log';

const maxAttempts = 4;
const leaseMs = 60_000;
const maxAgeSeconds = 7 * 24 * 60 * 60;

type Delivery = IntegrationDeliveryRecord;

type MetaDeliveryData = {
  eventTime: number;
  valueCents?: number;
  /** Código da aba "Eventos de teste" da Meta, só nas entregas de teste. */
  testCode?: string;
} & (
  | {
      channel: 'whatsapp';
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

export async function buildMetaPayload(
  delivery: Pick<Delivery, 'event_name' | 'event_id'>,
  data: MetaDeliveryData,
  phoneNumberId: string | null,
  phone: string | null,
  now: number,
  pageId: string | null = null,
) {
  const channel = parseRequiredChannel(data.channel);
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
      // Sem o clique, a Meta tenta achar o anúncio pelo telefone embaralhado (só cliques de até 7 dias).
      const digits = normalizedTrackingPhone(phone);
      if (!digits)
        return { error: data.clickId ? 'CLICK_EXPIRED' : 'META_IDENTITY_MISSING' } as const;
      // Sem o clique, a Meta exige a Página; sem `page_id`, ela tenta achar pela ligação do número.
      if (pageId) userData.page_id = pageId;
      if (phoneNumberId) userData.whatsapp_phone_number_id = phoneNumberId;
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
          messaging_channel: channel,
          user_data: userData,
          ...(purchase ? { custom_data: { currency: 'BRL', value: data.valueCents! / 100 } } : {}),
        },
      ],
      ...(data.testCode ? { test_event_code: data.testCode } : {}),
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
  CLICK_EXPIRED: 'O clique no anúncio tem mais de sete dias e a conversa não tem telefone.',
  META_IDENTITY_MISSING: 'A conversa não veio de um anúncio recente nem tem telefone.',
  META_IG_IDENTITY_MISSING: 'O evento exige uma conta do Instagram e uma conversa válidas.',
  INVALID_PAYLOAD: 'Os dados do evento são inválidos.',
};

type MetaDestination = { datasetId: string; token: string } | { failure: Outcome };

/**
 * Para onde vai o aviso: o pixel próprio, se o dono colou um, ou o conjunto de dados da conta
 * conectada. Na primeira vez, pede o conjunto à Meta e guarda para os próximos avisos.
 */
/** O número de teste da Meta não tem Página ligada: só ele, sem chave própria, usa a de laboratório. */
function labPageId(env: Env, cfg: MetaDeliveryCredentials) {
  return !cfg.account_token_enc && env.WA_LAB_TOKEN ? env.WA_LAB_PAGE_ID?.trim() || null : null;
}

async function metaDestination(
  env: Env,
  delivery: Delivery,
  channel: 'whatsapp' | 'instagram',
  cfg: MetaDeliveryCredentials,
  request: IntegrationFetch,
  signal: AbortSignal,
): Promise<MetaDestination> {
  if (cfg.meta_custom_dataset_id) {
    const token = await decryptEncryptedTenantTokenForEnv(cfg.meta_custom_token_enc, env);
    if (!token)
      return { failure: failure('CREDENTIAL_UNAVAILABLE', 'A chave do pixel está indisponível.') };
    return { datasetId: cfg.meta_custom_dataset_id, token };
  }
  const token =
    channel === 'whatsapp'
      ? await resolveTenantAccessToken({ access_token_enc: cfg.account_token_enc }, env)
      : await decryptEncryptedTenantTokenForEnv(cfg.account_token_enc, env);
  if (!token)
    return { failure: failure('CREDENTIAL_UNAVAILABLE', 'A conexão do canal está indisponível.') };
  if (cfg.dataset_id && cfg.dataset_account === cfg.account_id)
    return { datasetId: cfg.dataset_id, token };
  const dataset = await requestChannelDataset(env, cfg.account_id, token, request, signal);
  if (!dataset.ok)
    return {
      failure: {
        httpStatus: dataset.status,
        errorCode: 'DATASET_UNAVAILABLE',
        excerpt: safeExcerpt(dataset.error, [token, cfg.account_id]),
        retry: dataset.retry,
      },
    };
  await saveChannelDataset(
    env.DB,
    delivery.tenant_id,
    channel,
    cfg.account_id,
    dataset.id,
    cfg.channel_account_id,
    cfg.connection_version,
  );
  return { datasetId: dataset.id, token };
}

async function sendMeta(
  env: Env,
  delivery: Delivery,
  request: IntegrationFetch,
  signal: AbortSignal,
  now: number,
  lease: string,
) {
  let data: MetaDeliveryData | null;
  try {
    data = JSON.parse(delivery.payload_json) as MetaDeliveryData | null;
  } catch {
    return failure('INVALID_PAYLOAD', 'Dados do evento inválidos.');
  }
  if (!data || !isSupportedChannel(data.channel))
    return failure('INVALID_CHANNEL', 'Canal inválido.');
  const { channel } = data;
  const cfg =
    data.channel === 'instagram'
      ? await findInstagramMetaDeliveryCredentials(
          env.DB,
          delivery,
          data.instagramAccountId,
          data.igSid,
        )
      : await findWhatsAppMetaDeliveryCredentials(env.DB, delivery);
  if (!cfg) return failure('DESTINATION_CHANGED', 'O canal foi desligado ou desconectado.');
  if (data.channel !== 'instagram' && data.wabaId !== cfg.account_id)
    return failure('DESTINATION_CHANGED', 'A conta WhatsApp foi alterada.');
  const result = await buildMetaPayload(
    delivery,
    delivery.is_test ? data : { ...data, testCode: undefined },
    cfg.phone_number_id,
    cfg.contact_phone,
    Math.floor(now / 1000),
    labPageId(env, cfg),
  );
  if (result.error) return failure(result.error, messages[result.error] ?? result.error);
  const destination = await metaDestination(env, delivery, channel, cfg, request, signal);
  if ('failure' in destination) return destination.failure;
  const { datasetId, token } = destination;
  const valid = await hasValidDeliveryLease(env.DB, delivery.id, lease);
  if (!valid) return failure('DESTINATION_CHANGED', 'O destino Meta foi alterado antes do envio.');
  const response = await request(graphUrl(env, encodeURIComponent(datasetId) + '/events'), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(result.payload),
    signal,
    redirect: 'manual',
  });
  const text = await responseText(response);
  let metadata: {
    events_received?: number;
    messages?: unknown;
    error?: Parameters<typeof graphErrorText>[0];
  } = {};
  try {
    metadata = JSON.parse(text) ?? {};
  } catch {}
  const { error, events_received: received } = metadata;
  if (response.ok && !error && typeof received === 'number' && received > 0) {
    // A Meta aceita e avisa à parte, por exemplo quando o código de teste não bate com uma sessão aberta.
    const notes = Array.isArray(metadata.messages)
      ? metadata.messages.filter((note): note is string => typeof note === 'string')
      : [];
    const excerpt = ['Eventos recebidos pela Meta: ' + received, ...notes].join(' — ');
    return { httpStatus: response.status, excerpt: safeExcerpt(excerpt, [token]) };
  }
  const userData = result.payload?.data[0].user_data;
  const excerpt = safeExcerpt(
    graphErrorText(error, 'A Meta não confirmou o recebimento do evento.'),
    [
      token,
      data.channel === 'instagram' ? data.igSid : data.clickId,
      data.channel === 'instagram' ? data.instagramAccountId : null,
      cfg.contact_phone,
      data.testCode,
      ...(userData?.ph ?? []),
    ],
  );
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
