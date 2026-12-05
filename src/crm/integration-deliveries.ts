import { createRequestLimiter } from '../shared/limited-fetch';
import { decryptEncryptedTenantTokenForEnv, getPrimaryMetaAppSecret } from '../account/auth';
import type { WorkspaceTrackingConfig, WorkspaceWebhook } from './tracking-contract';
import type { Env } from '../shared/types';
import {
  verifyWebhookDestination,
  WebhookDestinationError,
  type IntegrationFetch,
} from './webhook-destination';
import { logError } from '../shared/log';

const maxAttempts = 4;
const leaseMs = 60_000;
const maxAgeSeconds = 7 * 24 * 60 * 60;

interface Delivery {
  id: string;
  tenant_id: string;
  kind: 'meta_capi' | 'webhook';
  target_id: string;
  event_name: string;
  event_id: string;
  conversation_id: string | null;
  payload_json: string;
  attempts: number;
  is_test: number;
}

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
  const appId = env.META_APP_ID;
  const appSecret = getPrimaryMetaAppSecret(env);
  const token = await decryptEncryptedTenantTokenForEnv(encryptedToken, env);
  if (!appId || !appSecret || !token) return false;
  const url = new URL(`https://graph.facebook.com/${env.GRAPH_VERSION || 'v26.0'}/debug_token`);
  url.searchParams.set('input_token', token);
  try {
    const response = await fetch(url.href, {
      headers: { authorization: `Bearer ${appId}|${appSecret}` },
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return false;
    const { data } = await response.json<{
      data?: {
        is_valid?: boolean;
        app_id?: string;
        scopes?: string[];
        granular_scopes?: { scope: string }[];
      };
    }>();
    return (
      data?.is_valid === true &&
      data.app_id === appId &&
      (data.scopes?.includes('instagram_manage_events') === true ||
        data.granular_scopes?.some(({ scope }) => scope === 'instagram_manage_events') === true)
    );
  } catch {
    return false;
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
    userData.instagram_business_account_id = data.instagramAccountId;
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
  type Credentials = Pick<
    WorkspaceTrackingConfig,
    'meta_page_id' | 'meta_access_token_enc' | 'meta_test_event_code'
  > & {
    contact_phone: string | null;
    waba_id: string | null;
  };
  const instagram = data.channel === 'instagram';
  const cfg = instagram
    ? await env.DB.prepare(`SELECT cfg.meta_instagram_test_event_code AS meta_test_event_code,
        a.access_token_enc AS meta_access_token_enc,NULL AS meta_page_id,NULL AS contact_phone,NULL AS waba_id
      FROM workspace_tracking_configs cfg JOIN tracking_workspaces t ON t.id=cfg.tenant_id
      JOIN conversations c ON c.tenant_id=t.id AND c.id=?2 AND c.channel='instagram' AND c.external_contact_id=?7
      JOIN channel_accounts a ON a.tenant_id=t.id AND a.id=c.channel_account_id AND a.channel='instagram'
        AND a.status='connected' AND a.external_account_id=?6 AND a.access_token_enc IS NOT NULL
      WHERE cfg.tenant_id=?1 AND cfg.meta_instagram_dataset_id=?3 AND cfg.meta_instagram_account_id=a.external_account_id
        AND (?4=1 OR cfg.meta_instagram_capi_enabled=1)
        AND EXISTS (SELECT 1 FROM integration_deliveries d WHERE d.id=?5 AND d.status='pending')`)
        .bind(
          delivery.tenant_id,
          delivery.conversation_id,
          delivery.target_id,
          delivery.is_test,
          delivery.id,
          data.instagramAccountId,
          data.igSid,
        )
        .first<Credentials>()
    : await env.DB.prepare(`SELECT cfg.*,COALESCE(c.wa_contact_phone,c.external_contact_id) AS contact_phone,t.waba_id FROM workspace_tracking_configs cfg
      JOIN tracking_workspaces t ON t.id=cfg.tenant_id
      LEFT JOIN conversations c ON c.tenant_id=t.id AND c.id=?2 AND c.channel='whatsapp'
      WHERE cfg.tenant_id=?1 AND cfg.meta_dataset_id=?3 AND (?4=1 OR cfg.meta_capi_enabled=1)
        AND EXISTS (SELECT 1 FROM integration_deliveries d WHERE d.id=?5 AND d.status='pending')`)
        .bind(
          delivery.tenant_id,
          delivery.conversation_id,
          delivery.target_id,
          delivery.is_test,
          delivery.id,
        )
        .first<Credentials>();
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
  const valid = await env.DB.prepare(
    'SELECT 1 AS valid FROM integration_deliveries WHERE id=?1 AND lease_token=?2',
  )
    .bind(delivery.id, lease)
    .first<number>('valid');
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
    error?: { code?: number; error_subcode?: number; is_transient?: boolean; message?: string };
  } = {};
  try {
    metadata = JSON.parse(text) ?? {};
  } catch {}
  const { error, events_received: received } = metadata;
  if (response.ok && !error && typeof received === 'number' && received > 0) {
    return { httpStatus: response.status, excerpt: 'Eventos recebidos pela Meta: ' + received };
  }
  const detail = error && [error.code, error.error_subcode].filter(Number.isInteger).join('/');
  const message =
    typeof error?.message === 'string'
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
  const webhook =
    await env.DB.prepare(`SELECT w.* FROM workspace_webhooks w JOIN tracking_workspaces t ON t.id=w.tenant_id
      WHERE w.tenant_id=?1 AND w.id=?2 AND (w.active=1 OR ?3=1)`)
      .bind(delivery.tenant_id, delivery.target_id, delivery.is_test)
      .first<WorkspaceWebhook>();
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
  const valid = await env.DB.prepare(
    'SELECT 1 AS valid FROM integration_deliveries WHERE id=?1 AND lease_token=?2',
  )
    .bind(delivery.id, lease)
    .first<number>('valid');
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
  const delivery = await env.DB.prepare(`UPDATE integration_deliveries
      SET attempts=attempts+1,lease_until=?2,lease_token=?3
      WHERE id=?1 AND status='pending' AND (next_attempt_at<=?4 OR (?5=1 AND is_test=1))
        AND lease_until<=?4 AND attempts<CASE WHEN is_test=1 THEN 1 ELSE ?6 END RETURNING *`)
    .bind(id, now + leaseMs, lease, now, options.deliveryId ? 1 : 0, maxAttempts)
    .first<Delivery>();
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
  await env.DB.prepare(`UPDATE integration_deliveries SET status=?3,http_status=?4,error_code=?5,response_excerpt=?6,
      next_attempt_at=?7,completed_at=datetime(?8),lease_token=NULL,lease_until=0 WHERE id=?1 AND lease_token=?2`)
    .bind(
      id,
      lease,
      status,
      outcome.httpStatus ?? null,
      outcome.errorCode ?? null,
      outcome.excerpt || null,
      retry ? finished + 60_000 * 2 ** (delivery.attempts - 1) : 0,
      retry ? null : new Date(finished).toISOString(),
    )
    .run();
}

export async function processIntegrationDeliveries(env: Env, options: DrainOptions = {}) {
  const now = options.now ?? Date.now();
  const limit = Math.min(options.limit ?? 15, 15);
  const request = options.request ?? createRequestLimiter().request;
  if (options.deliveryId) {
    await processDelivery(env, options.deliveryId, request, options);
    return;
  }
  await env.DB.prepare(`UPDATE integration_deliveries SET status='failed',error_code='LEASE_EXPIRED',
      completed_at=datetime(?1),lease_token=NULL,lease_until=0 WHERE id IN (
      SELECT id FROM integration_deliveries WHERE status='pending' AND lease_until<=?2 AND next_attempt_at<=?2
        AND attempts>=CASE WHEN is_test=1 THEN 1 ELSE ?3 END AND (?4 IS NULL OR tenant_id=?4)
      ORDER BY next_attempt_at LIMIT ?5)`)
    .bind(new Date(now).toISOString(), now, maxAttempts, options.tenantId ?? null, limit)
    .run();
  const { results } = await env.DB.prepare(`SELECT id FROM integration_deliveries
      WHERE status='pending' AND next_attempt_at<=?1 AND lease_until<=?1 AND (?2 IS NULL OR tenant_id=?2)
      ORDER BY next_attempt_at,created_at,id LIMIT ?3`)
    .bind(now, options.tenantId ?? null, limit)
    .all<{ id: string }>();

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
  await db
    .prepare(`DELETE FROM integration_deliveries WHERE id IN (
    SELECT id FROM integration_deliveries WHERE status IN ('sent','failed') AND completed_at IS NOT NULL
      AND completed_at<datetime(?1) ORDER BY completed_at LIMIT 1000)`)
    .bind(cutoff)
    .run();
}
