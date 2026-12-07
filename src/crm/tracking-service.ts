import { encryptTenantTokenForEnv, isEncryptedTenantToken } from '../account';
import { instagramAccountForWorkspace } from '../channels';
import { AppError } from '../shared/errors';
import type { Env, Tenant } from '../shared/types';
import {
  buildMetaPayload,
  canSendInstagramCapi,
  processIntegrationDeliveries,
  startIntegrationDeliveries,
} from './integration-deliveries';
import {
  defaultCapiEvents,
  trackingWebhookEvents,
  type CapiEvents,
  type CapiTestInput,
  type ConversionInput,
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
    meta_capi_enabled: config?.meta_capi_enabled === 1,
    meta_dataset_id: config?.meta_dataset_id ?? null,
    meta_page_id: config?.meta_page_id ?? null,
    meta_test_event_code: config?.meta_test_event_code ?? null,
    meta_instagram_capi_enabled: config?.meta_instagram_capi_enabled === 1,
    meta_instagram_dataset_id: config?.meta_instagram_dataset_id ?? null,
    meta_instagram_test_event_code: config?.meta_instagram_test_event_code ?? null,
    has_meta_token: isEncryptedTenantToken(config?.meta_access_token_enc),
    capi_events: {
      ...defaultCapiEvents,
      ...JSON.parse(config?.capi_events_json ?? '{}'),
    } as CapiEvents,
    text_rules: JSON.parse(config?.text_rules_json ?? '[]') as TextTrackingRule[],
  };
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

export async function getTrackingState(db: D1Database, tenantId: string) {
  const [config, hooks, deliveries] = await Promise.all([
    trackingConfig(db, tenantId),
    listWorkspaceWebhooks(db, tenantId),
    recentIntegrationDeliveries(db, tenantId),
  ]);
  return {
    ...publicTrackingConfig(config),
    webhooks: hooks.map(publicWebhook),
    deliveries: deliveries.deliveries,
    deliveries_total: deliveries.total,
  };
}

export async function patchTrackingConfig(
  env: Env,
  tenantId: string,
  body: TrackingConfigPatchInput,
) {
  const changes: TrackingConfigChange[] = [];
  const set = (column: TrackingConfigColumn, value: string | number | null, mergeJson = false) =>
    changes.push({ column, value, mergeJson });

  if (body.meta_capi_enabled !== undefined) {
    set('meta_capi_enabled', toggle(body.meta_capi_enabled));
  }
  if ('meta_dataset_id' in body) {
    set('meta_dataset_id', idField(body.meta_dataset_id, 'Dataset ID'));
  }
  if ('meta_page_id' in body) set('meta_page_id', idField(body.meta_page_id, 'Page ID'));
  if ('meta_test_event_code' in body) {
    set('meta_test_event_code', nullableText(body.meta_test_event_code, 'Código de teste', 150));
  }
  if ('meta_instagram_test_event_code' in body) {
    set(
      'meta_instagram_test_event_code',
      nullableText(body.meta_instagram_test_event_code, 'Código de teste do Instagram', 150),
    );
  }
  if ('meta_instagram_dataset_id' in body || 'meta_instagram_capi_enabled' in body) {
    const config = await trackingConfig(env.DB, tenantId);
    const previousDataset = config?.meta_instagram_dataset_id ?? null;
    const dataset =
      'meta_instagram_dataset_id' in body
        ? idField(body.meta_instagram_dataset_id, 'Dataset ID do Instagram')
        : previousDataset;
    const wasEnabled = config?.meta_instagram_capi_enabled ?? 0;
    const enabled =
      body.meta_instagram_capi_enabled !== undefined
        ? toggle(body.meta_instagram_capi_enabled)
        : wasEnabled;
    let profileId = config?.meta_instagram_account_id ?? null;
    if (enabled && !dataset) throw new TrackingInputError('Informe o Dataset ID do Instagram.');
    const changingDataset = dataset !== previousDataset;
    if (dataset && (changingDataset || !profileId || (enabled && !wasEnabled))) {
      const account = await instagramAccountForWorkspace(env.DB, tenantId);
      if (account?.status !== 'connected' || !account.access_token_enc) {
        throw new TrackingInputError(
          'Conecte o perfil profissional do Instagram para configurar a CAPI.',
        );
      }
      if (profileId && profileId !== account.external_account_id && !changingDataset) {
        throw new TrackingInputError('Salve o dataset vinculado ao perfil do Instagram conectado.');
      }
      if (enabled && !(await canSendInstagramCapi(env, account.access_token_enc))) {
        throw new TrackingInputError(
          'Reconecte o Instagram com a permissão instagram_manage_events para ativar a CAPI.',
        );
      }
      profileId = account.external_account_id;
    }
    set('meta_instagram_dataset_id', dataset);
    set('meta_instagram_account_id', dataset ? profileId : null);
    set('meta_instagram_capi_enabled', enabled);
  }
  if (body.meta_access_token) {
    set(
      'meta_access_token_enc',
      await encryptTenantTokenForEnv(text(body.meta_access_token, 'Token da Meta', 4096), env),
    );
  }
  if (body.capi_events) set('capi_events_json', JSON.stringify(body.capi_events), true);
  if (body.text_rules) {
    set('text_rules_json', JSON.stringify(normalizeTrackingRules(body.text_rules)));
  }
  await updateTrackingConfig(env.DB, tenantId, changes);
  return getTrackingState(env.DB, tenantId);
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
  const config = await trackingConfig(env.DB, tenant.id);
  if (channel === 'instagram') {
    if (!config?.meta_instagram_dataset_id || !config.meta_instagram_test_event_code) {
      throw new TrackingInputError(
        'Salve o Dataset ID e o código de teste do Instagram antes de testar.',
      );
    }
    const conversation = await instagramCapiTestConversation(
      env.DB,
      tenant.id,
      id,
      config.meta_instagram_account_id,
    );
    if (!conversation) {
      return {
        status: 404,
        body: { error: 'Conversa não encontrada para o perfil do Instagram configurado.' },
      };
    }
    return runTestDelivery(
      env,
      tenant.id,
      'meta_capi',
      config.meta_instagram_dataset_id,
      'LeadSubmitted',
      'pazo_evt_test_' + crypto.randomUUID(),
      { channel, eventTime: Math.floor(Date.now() / 1000), ...conversation },
      id,
    );
  }
  if (!config?.meta_test_event_code) {
    throw new TrackingInputError('Salve um Test Event Code antes de testar.');
  }
  if (!config?.meta_dataset_id || !isEncryptedTenantToken(config.meta_access_token_enc)) {
    throw new TrackingInputError('Salve o Dataset ID e o token antes de testar.');
  }
  const conversation = await whatsappCapiTestConversation(env.DB, tenant.id, id);
  if (!conversation) return { status: 404, body: { error: 'Conversa não encontrada.' } };
  const event_id = 'pazo_evt_test_' + crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const data = {
    eventTime: now,
    wabaId: tenant.whatsapp?.waba_id ?? null,
    clickId: conversation.ctwa_clid,
    clickTime: conversation.click_time,
  };
  const candidate = await buildMetaPayload(
    { event_name: 'LeadSubmitted', event_id },
    data,
    config.meta_page_id,
    config.meta_test_event_code,
    conversation.contact_phone,
    now,
  );
  if (candidate.error) {
    throw new TrackingInputError(
      'Escolha uma conversa com clique recente ou configure o Page ID para usar o telefone.',
    );
  }
  return runTestDelivery(
    env,
    tenant.id,
    'meta_capi',
    config.meta_dataset_id,
    'LeadSubmitted',
    event_id,
    data,
    id,
  );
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
