import {
  decryptEncryptedTenantTokenForEnv,
  encryptTenantTokenForEnv,
  isEncryptedTenantToken,
  resolveTenantAccessToken,
} from '../account';
import { instagramAccountForWorkspace } from '../channels';
import { AppError } from '../shared/errors';
import type { Env, Tenant } from '../shared/types';
import { logError } from '../shared/log';
import {
  buildMetaPayload,
  processIntegrationDeliveries,
  startIntegrationDeliveries,
} from './integration-deliveries';
import { metaEventsPermission, readCustomPixel, requestChannelDataset } from './meta-dataset';
import {
  defaultCapiEvents,
  trackingWebhookEvents,
  type CapiEvents,
  type CapiTestInput,
  type ConversionInput,
  type MetaChannel,
  type MetaChannelState,
  type TextTrackingRule,
  type TrackingConfigPatchInput,
  type WorkspaceTrackingConfig,
  type WorkspaceWebhook,
  type WorkspaceWebhookInput,
} from './tracking-contract';
import { findSale, insertSale, validReais } from './tracking-repo';
import {
  deleteWorkspaceWebhook,
  insertTestDelivery,
  insertWorkspaceWebhook,
  instagramCapiTestConversation,
  integrationDelivery,
  listWorkspaceWebhooks,
  recentIntegrationDeliveries,
  saveChannelDataset,
  trackingConfig,
  updateTrackingConfig,
  updateWorkspaceWebhook,
  whatsappCapiTestConversation,
  workspaceWebhook,
  type TrackingConfigChange,
  type TrackingConfigColumn,
} from './tracking-settings-repo';
import { verifyWebhookDestination } from './webhook-destination';

export class TrackingInputError extends AppError {
  constructor(message: string) {
    super(400, undefined, message);
  }
}

export interface TrackingActionResult {
  status: number;
  body: unknown;
}

const disabledResult: TrackingActionResult = {
  status: 403,
  body: { error: 'O módulo de tráfego está desativado.', code: 'MODULE_DISABLED' },
};

function text(value: string | undefined, label: string, max: number) {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length > max) throw new TrackingInputError(label + ' inválido.');
  return trimmed;
}

const toggle = (value: boolean) => (value ? 1 : 0);

function nullableText(value: string | null | undefined, label: string, max: number) {
  return value === null || value === '' ? null : text(value, label, max);
}

function idField(value: string | null | undefined, label: string) {
  const id = nullableText(value, label, 40);
  if (id && !/^\d+$/.test(id)) {
    throw new TrackingInputError(label + ' deve conter somente números.');
  }
  return id;
}

function normalizeTrackingRules(value: TextTrackingRule[]) {
  if (value.length > 30) throw new TrackingInputError('Informe até 30 regras de rastreamento.');
  const ids = new Set<string>();
  return value.map((rule) => {
    const id = text(rule.id, 'ID da regra', 100);
    if (ids.has(id)) throw new TrackingInputError('Cada regra deve ter um ID único.');
    ids.add(id);
    return {
      id,
      matchText: text(rule.matchText, 'Frase da regra', 200),
      sourceLabel: text(rule.sourceLabel, 'Origem', 100),
      campaignLabel: text(rule.campaignLabel, 'Campanha', 100),
    } satisfies TextTrackingRule;
  });
}

function publicTrackingConfig(config: WorkspaceTrackingConfig | null) {
  return {
    custom_pixel: config?.meta_custom_dataset_id
      ? { dataset_id: config.meta_custom_dataset_id }
      : null,
    capi_events: {
      ...defaultCapiEvents,
      ...JSON.parse(config?.capi_events_json ?? '{}'),
    } as CapiEvents,
    text_rules: JSON.parse(config?.text_rules_json ?? '[]') as TextTrackingRule[],
  };
}

interface ChannelConnection {
  account: string;
  token: string;
}

/** Conta conectada do canal e a chave que fala com a Meta por ela (a mesma das mensagens). */
async function channelConnection(
  env: Env,
  tenant: Tenant,
  channel: MetaChannel,
): Promise<ChannelConnection | null> {
  if (channel === 'whatsapp') {
    const account = tenant.whatsapp;
    const waba = account?.waba_id?.trim();
    const token = waba ? await resolveTenantAccessToken(account, env) : null;
    return waba && token ? { account: waba, token } : null;
  }
  const account = await instagramAccountForWorkspace(env.DB, tenant.id);
  if (account?.status !== 'connected') return null;
  const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
  return token ? { account: account.external_account_id, token } : null;
}

/**
 * Situação de um canal na tela. Com a permissão em dia e sem pixel próprio, já pede à Meta o
 * conjunto de dados da conexão, para o primeiro aviso não esperar por isso.
 */
async function metaChannelState(
  env: Env,
  tenant: Tenant,
  channel: MetaChannel,
  config: WorkspaceTrackingConfig | null,
): Promise<MetaChannelState> {
  const enabled =
    (channel === 'whatsapp' ? config?.meta_whatsapp_enabled : config?.meta_instagram_enabled) !== 0;
  if (!enabled) return { enabled, status: 'off' };
  const connection = await channelConnection(env, tenant, channel);
  if (!connection) return { enabled, status: 'not_connected' };
  if (config?.meta_custom_dataset_id) return { enabled, status: 'ready' };
  const permission = await metaEventsPermission(env, channel, connection.token);
  if (permission === 'missing') return { enabled, status: 'needs_reconnect' };
  const saved =
    channel === 'whatsapp'
      ? config?.meta_whatsapp_dataset_account
      : config?.meta_instagram_dataset_account;
  if (permission === 'granted' && saved !== connection.account) {
    await ensureChannelDataset(env, tenant.id, channel, connection);
  }
  return { enabled, status: 'ready' };
}

async function ensureChannelDataset(
  env: Env,
  tenantId: string,
  channel: MetaChannel,
  connection: ChannelConnection,
) {
  try {
    const dataset = await requestChannelDataset(
      env,
      connection.account,
      connection.token,
      fetch,
      AbortSignal.timeout(8_000),
    );
    if (dataset.ok) {
      await saveChannelDataset(env.DB, tenantId, channel, connection.account, dataset.id);
    } else {
      logError('META_DATASET_UNAVAILABLE', {
        tenant_id: tenantId,
        channel,
        details: { status: dataset.status, error: dataset.error },
      });
    }
  } catch (error) {
    logError('META_DATASET_UNAVAILABLE', { tenant_id: tenantId, channel, error });
  }
}

function publicWebhook(webhook: WorkspaceWebhook) {
  return {
    id: webhook.id,
    name: webhook.name,
    url: webhook.url,
    active: webhook.active === 1,
    events: JSON.parse(webhook.events_json) as string[],
    has_secret: isEncryptedTenantToken(webhook.secret_enc),
    created_at: webhook.created_at,
  };
}

function normalizeWebhookEvents(value: string[] | undefined) {
  if (
    !value?.length ||
    value.length > trackingWebhookEvents.length ||
    value.some((event) => !(trackingWebhookEvents as readonly string[]).includes(event))
  ) {
    throw new TrackingInputError('Selecione pelo menos um evento válido.');
  }
  return JSON.stringify([...new Set(value)]);
}

async function runTestDelivery(
  env: Env,
  tenantId: string,
  kind: 'meta_capi' | 'webhook',
  target: string,
  eventName: string,
  eventId: string,
  body: unknown,
  conversationId: string | null = null,
): Promise<TrackingActionResult> {
  const id = crypto.randomUUID();
  const inserted = await insertTestDelivery(env.DB, tenantId, {
    id,
    kind,
    target,
    eventName,
    eventId,
    conversationId,
    payload: body,
    nextAttemptAt: Date.now() + 15_000,
  });
  if (!inserted) return disabledResult;
  await processIntegrationDeliveries(env, { deliveryId: id });
  const delivery = await integrationDelivery(env.DB, tenantId, id);
  return { status: 200, body: { success: delivery?.status === 'sent', delivery } };
}

export async function listPublicWorkspaceWebhooks(db: D1Database, tenantId: string) {
  const webhooks = await listWorkspaceWebhooks(db, tenantId);
  return { webhooks: webhooks.map(publicWebhook) };
}

export async function getTrackingState(env: Env, tenant: Tenant) {
  const [config, hooks, deliveries] = await Promise.all([
    trackingConfig(env.DB, tenant.id),
    listWorkspaceWebhooks(env.DB, tenant.id),
    recentIntegrationDeliveries(env.DB, tenant.id),
  ]);
  const [whatsapp, instagram] = await Promise.all([
    metaChannelState(env, tenant, 'whatsapp', config),
    metaChannelState(env, tenant, 'instagram', config),
  ]);
  return {
    ...publicTrackingConfig(config),
    channels: { whatsapp, instagram },
    webhooks: hooks.map(publicWebhook),
    deliveries: deliveries.deliveries,
    deliveries_total: deliveries.total,
  };
}

async function customPixelChanges(
  env: Env,
  tenantId: string,
  input: NonNullable<TrackingConfigPatchInput['custom_pixel']>,
) {
  const datasetId = idField(input.dataset_id, 'Número do pixel');
  if (!datasetId) throw new TrackingInputError('Informe o número do pixel.');
  const config = await trackingConfig(env.DB, tenantId);
  const typed = input.token?.trim();
  let token = typed ? text(typed, 'Chave do pixel', 4096) : null;
  if (!token) {
    if (config?.meta_custom_dataset_id !== datasetId || !config.meta_custom_token_enc) {
      throw new TrackingInputError('Cole a chave de acesso desse pixel.');
    }
    token = await decryptEncryptedTenantTokenForEnv(config.meta_custom_token_enc, env);
    if (!token) throw new TrackingInputError('Cole a chave de acesso desse pixel de novo.');
  }
  let pixel: Awaited<ReturnType<typeof readCustomPixel>>;
  try {
    pixel = await readCustomPixel(env, datasetId, token);
  } catch {
    throw new TrackingInputError(
      'Não consegui falar com a Meta agora. Tente de novo em instantes.',
    );
  }
  if (!pixel.ok) {
    throw new TrackingInputError('Essa chave não abre esse pixel. Confira o número e a chave.');
  }
  return [
    { column: 'meta_custom_dataset_id', value: datasetId },
    {
      column: 'meta_custom_token_enc',
      value: typed ? await encryptTenantTokenForEnv(token, env) : config!.meta_custom_token_enc,
    },
  ] satisfies TrackingConfigChange[];
}

export async function patchTrackingConfig(
  env: Env,
  tenant: Tenant,
  body: TrackingConfigPatchInput,
) {
  const changes: TrackingConfigChange[] = [];
  const set = (column: TrackingConfigColumn, value: string | number | null, mergeJson = false) =>
    changes.push({ column, value, mergeJson });

  if (body.meta_whatsapp_enabled !== undefined) {
    set('meta_whatsapp_enabled', toggle(body.meta_whatsapp_enabled));
  }
  if (body.meta_instagram_enabled !== undefined) {
    set('meta_instagram_enabled', toggle(body.meta_instagram_enabled));
  }
  if (body.custom_pixel === null) {
    set('meta_custom_dataset_id', null);
    set('meta_custom_token_enc', null);
  } else if (body.custom_pixel) {
    changes.push(...(await customPixelChanges(env, tenant.id, body.custom_pixel)));
  }
  if (body.capi_events) set('capi_events_json', JSON.stringify(body.capi_events), true);
  if (body.text_rules) {
    set('text_rules_json', JSON.stringify(normalizeTrackingRules(body.text_rules)));
  }
  await updateTrackingConfig(env.DB, tenant.id, changes);
  return getTrackingState(env, tenant);
}

export function getWorkspaceWebhook(db: D1Database, tenantId: string, id: string) {
  return workspaceWebhook(db, tenantId, id);
}

export async function saveWorkspaceWebhook(
  env: Env,
  tenantId: string,
  body: WorkspaceWebhookInput,
  existing?: WorkspaceWebhook,
): Promise<TrackingActionResult> {
  const name =
    'name' in body || !existing ? text(body.name, 'Nome do webhook', 120) : existing.name;
  let url = 'url' in body || !existing ? text(body.url, 'URL do webhook', 2048) : existing.url;
  if (url !== existing?.url) {
    url = (await verifyWebhookDestination(url, fetch, undefined, true)).href;
  }
  const events =
    'events' in body || !existing ? normalizeWebhookEvents(body.events) : existing.events_json;
  const active = body.active !== undefined ? toggle(body.active) : (existing?.active ?? 1);
  let secret = existing?.secret_enc ?? null;
  if (body.secret === null) secret = null;
  else if ('secret' in body && body.secret !== '') {
    secret = await encryptTenantTokenForEnv(text(body.secret, 'Segredo do webhook', 512), env);
  }
  const id = existing?.id ?? crypto.randomUUID();
  const fields = { name, url, events_json: events, active, secret_enc: secret };
  const saved = existing
    ? await updateWorkspaceWebhook(env.DB, tenantId, id, fields, {
        name: 'name' in body,
        url: 'url' in body,
        events_json: 'events' in body,
        active: 'active' in body,
        secret_enc: 'secret' in body && body.secret !== '',
      })
    : await insertWorkspaceWebhook(env.DB, tenantId, id, fields);
  if (!saved) {
    return { status: 409, body: { error: 'O destino mudou ou foi desativado.' } };
  }
  const webhook = await workspaceWebhook(env.DB, tenantId, id);
  return webhook
    ? { status: existing ? 200 : 201, body: publicWebhook(webhook) }
    : { status: 404, body: { error: 'Webhook não encontrado.' } };
}

export async function removeWorkspaceWebhook(db: D1Database, tenantId: string, id: string) {
  await deleteWorkspaceWebhook(db, tenantId, id);
  return { success: true };
}

export async function sendCapiTest(
  env: Env,
  tenant: Tenant,
  body: CapiTestInput,
): Promise<TrackingActionResult> {
  const channel = body.channel ?? 'whatsapp';
  if (channel !== 'whatsapp' && channel !== 'instagram') {
    throw new TrackingInputError('Canal inválido.');
  }
  const id = text(body.conversation_id, 'Conversa', 100);
  const testCode = body.test_code?.trim();
  if (!testCode) throw new TrackingInputError('Cole o código de teste da Meta.');
  text(testCode, 'Código de teste', 150);
  const eventId = 'pazo_evt_test_' + crypto.randomUUID();
  const eventTime = Math.floor(Date.now() / 1000);
  if (channel === 'instagram') {
    const conversation = await instagramCapiTestConversation(env.DB, tenant.id, id);
    if (!conversation) {
      return {
        status: 404,
        body: { error: 'Essa conversa não é do Instagram conectado.' },
      };
    }
    return runTestDelivery(
      env,
      tenant.id,
      'meta_capi',
      channel,
      'LeadSubmitted',
      eventId,
      { channel, eventTime, testCode, ...conversation },
      id,
    );
  }
  const wabaId = tenant.whatsapp?.waba_id ?? null;
  if (!wabaId) throw new TrackingInputError('Conecte o WhatsApp antes de testar.');
  const conversation = await whatsappCapiTestConversation(env.DB, tenant.id, id);
  if (!conversation) return { status: 404, body: { error: 'Conversa não encontrada.' } };
  const data = {
    channel,
    eventTime,
    testCode,
    wabaId,
    clickId: conversation.ctwa_clid,
    clickTime: conversation.click_time,
  } as const;
  const candidate = await buildMetaPayload(
    { event_name: 'LeadSubmitted', event_id: eventId },
    data,
    null,
    conversation.contact_phone,
    eventTime,
  );
  if (candidate.error) {
    throw new TrackingInputError('Escolha uma conversa que veio de anúncio ou que tenha telefone.');
  }
  return runTestDelivery(env, tenant.id, 'meta_capi', channel, 'LeadSubmitted', eventId, data, id);
}

export function sendWebhookTest(
  env: Env,
  tenantId: string,
  webhookId: string,
): Promise<TrackingActionResult> {
  const event_id = 'pazo_evt_test_' + crypto.randomUUID();
  const payload = {
    event: 'webhook.test',
    event_id,
    occurred_at: new Date().toISOString(),
    workspace_id: tenantId,
    data: { test: true },
  };
  return runTestDelivery(env, tenantId, 'webhook', webhookId, 'webhook.test', event_id, payload);
}

export async function recordConversion(
  env: Env,
  tenantId: string,
  channel: string,
  conversationId: string,
  actor: { id: number; name: string },
  body: ConversionInput,
  key: string | undefined,
  ctx?: ExecutionContext,
) {
  const cents = validReais(body.value);
  if (cents === null) {
    throw new AppError(
      400,
      undefined,
      'Informe um valor positivo em reais com até duas casas decimais.',
    );
  }
  const notes = body.notes?.trim() ?? '';
  if (notes.length > 1000) {
    throw new AppError(400, undefined, 'A observação deve ter até 1.000 caracteres.');
  }
  if (!key) {
    throw new AppError(400, undefined, 'Envie uma chave de idempotência válida.');
  }
  const expectedCount = body.expected_count;
  if (expectedCount !== undefined && (!Number.isSafeInteger(expectedCount) || expectedCount < 0)) {
    throw new AppError(400, undefined, 'Contagem de vendas inválida.');
  }
  const id = crypto.randomUUID();
  const inserted = await insertSale(env.DB, {
    id,
    tenantId,
    conversationId,
    channel,
    actor,
    cents,
    notes,
    key,
    expectedCount,
  }).run();
  const conversion = await findSale(env.DB, tenantId, conversationId, id, key);
  if (!conversion) {
    throw new AppError(
      409,
      undefined,
      'O histórico de vendas mudou. Atualize a conversa e tente novamente.',
    );
  }
  if (conversion.value_cents !== cents || conversion.notes !== notes) {
    throw new AppError(409, undefined, 'Esta chave já foi usada para outra venda.');
  }
  const created = Boolean(inserted.meta.changes);
  if (created) startIntegrationDeliveries(env, ctx, tenantId);
  return { conversion, created };
}
