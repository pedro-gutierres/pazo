import { encryptTenantTokenForEnv, isEncryptedTenantToken } from '../account/auth';
import { jsonResponse } from '../shared/http';
import {
  buildMetaPayload,
  canSendInstagramCapi,
  processIntegrationDeliveries,
} from '../crm/integration-deliveries';
import { instagramAccountForWorkspace } from '../channels';
import {
  defaultCapiEvents,
  trackingWebhookEvents,
  type CapiEvents,
  type TextTrackingRule,
  type WorkspaceTrackingConfig,
  type WorkspaceWebhook,
} from '../crm/tracking-contract';
import type { Env, Tenant } from '../shared/types';
import { verifyWebhookDestination, WebhookDestinationError } from '../crm/webhook-destination';
import { parseWorkspaceModules } from '../account/workspace-modules';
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
} from '../crm/tracking-settings-repo';

class TrackingInputError extends Error {}

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TrackingInputError('JSON inválido.');
  return value as JsonObject;
}

async function readBody(request: Request) {
  try {
    return object(await request.json());
  } catch {
    throw new TrackingInputError('JSON inválido.');
  }
}

function text(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new TrackingInputError(label + ' inválido.');
  }
  return value.trim();
}

function toggle(value: unknown, label: string) {
  if (typeof value !== 'boolean') throw new TrackingInputError(label + ' inválido.');
  return value ? 1 : 0;
}

function nullableText(value: unknown, label: string, max: number) {
  return value === null || value === '' ? null : text(value, label, max);
}

function idField(value: unknown, label: string) {
  const id = nullableText(value, label, 40);
  if (id && !/^\d+$/.test(id))
    throw new TrackingInputError(label + ' deve conter somente números.');
  return id;
}

function trackingRules(value: unknown) {
  if (!Array.isArray(value) || value.length > 30)
    throw new TrackingInputError('Informe até 30 regras de rastreamento.');
  const ids = new Set<string>();
  return value.map((item) => {
    const rule = object(item);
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

function eventFlags(value: unknown) {
  const input = object(value);
  for (const [key, enabled] of Object.entries(input)) {
    if (!Object.hasOwn(defaultCapiEvents, key) || typeof enabled !== 'boolean') {
      throw new TrackingInputError('Configuração de eventos CAPI inválida.');
    }
  }
  return input as Partial<CapiEvents>;
}

function publicConfig(config: WorkspaceTrackingConfig | null) {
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

async function trackingState(db: D1Database, tenantId: string) {
  const [config, hooks, deliveries] = await Promise.all([
    trackingConfig(db, tenantId),
    listWorkspaceWebhooks(db, tenantId),
    recentIntegrationDeliveries(db, tenantId),
  ]);
  return {
    ...publicConfig(config),
    webhooks: hooks.map(publicWebhook),
    deliveries,
  };
}

async function updateTracking(request: Request, env: Env, tenantId: string) {
  const body = await readBody(request);
  const changes: TrackingConfigChange[] = [];
  const set = (column: TrackingConfigColumn, value: string | number | null, mergeJson = false) =>
    changes.push({ column, value, mergeJson });
  if ('meta_capi_enabled' in body)
    set('meta_capi_enabled', toggle(body.meta_capi_enabled, 'Estado da CAPI'));
  if ('meta_dataset_id' in body)
    set('meta_dataset_id', idField(body.meta_dataset_id, 'Dataset ID'));
  if ('meta_page_id' in body) set('meta_page_id', idField(body.meta_page_id, 'Page ID'));
  if ('meta_test_event_code' in body)
    set('meta_test_event_code', nullableText(body.meta_test_event_code, 'Código de teste', 150));
  if ('meta_instagram_test_event_code' in body)
    set(
      'meta_instagram_test_event_code',
      nullableText(body.meta_instagram_test_event_code, 'Código de teste do Instagram', 150),
    );
  if ('meta_instagram_dataset_id' in body || 'meta_instagram_capi_enabled' in body) {
    const config = await trackingConfig(env.DB, tenantId);
    const previousDataset = config?.meta_instagram_dataset_id ?? null;
    const dataset =
      'meta_instagram_dataset_id' in body
        ? idField(body.meta_instagram_dataset_id, 'Dataset ID do Instagram')
        : previousDataset;
    const wasEnabled = config?.meta_instagram_capi_enabled ?? 0;
    const enabled =
      'meta_instagram_capi_enabled' in body
        ? toggle(body.meta_instagram_capi_enabled, 'Estado da CAPI do Instagram')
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
  if ('meta_access_token' in body && body.meta_access_token !== '') {
    set(
      'meta_access_token_enc',
      await encryptTenantTokenForEnv(text(body.meta_access_token, 'Token da Meta', 4096), env),
    );
  }
  if ('capi_events' in body)
    set('capi_events_json', JSON.stringify(eventFlags(body.capi_events)), true);
  if ('text_rules' in body) set('text_rules_json', JSON.stringify(trackingRules(body.text_rules)));
  await updateTrackingConfig(env.DB, tenantId, changes);
  return jsonResponse(await trackingState(env.DB, tenantId));
}

function webhookEvents(value: unknown) {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > trackingWebhookEvents.length ||
    value.some((event) => !trackingWebhookEvents.includes(event))
  ) {
    throw new TrackingInputError('Selecione pelo menos um evento válido.');
  }
  return JSON.stringify([...new Set(value)]);
}

async function saveWebhook(
  request: Request,
  env: Env,
  tenantId: string,
  existing?: WorkspaceWebhook,
) {
  const body = await readBody(request);
  const name =
    'name' in body || !existing ? text(body.name, 'Nome do webhook', 120) : existing.name;
  let url = 'url' in body || !existing ? text(body.url, 'URL do webhook', 2048) : existing.url;
  if (url !== existing?.url)
    url = (await verifyWebhookDestination(url, fetch, undefined, true)).href;
  const events = 'events' in body || !existing ? webhookEvents(body.events) : existing.events_json;
  const active =
    'active' in body ? toggle(body.active, 'Estado do webhook') : (existing?.active ?? 1);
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
  if (!saved) return jsonResponse({ error: 'O destino mudou ou foi desativado.' }, 409);
  const webhook = await workspaceWebhook(env.DB, tenantId, id);
  return webhook
    ? jsonResponse(publicWebhook(webhook), existing ? 200 : 201)
    : jsonResponse({ error: 'Webhook não encontrado.' }, 404);
}

async function testDelivery(
  env: Env,
  tenantId: string,
  kind: 'meta_capi' | 'webhook',
  target: string,
  eventName: string,
  eventId: string,
  body: unknown,
  conversationId: string | null = null,
) {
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
  if (!inserted) return disabled();
  await processIntegrationDeliveries(env, { deliveryId: id });
  const delivery = await integrationDelivery(env.DB, tenantId, id);
  return jsonResponse({ success: delivery?.status === 'sent', delivery });
}

async function testMeta(request: Request, env: Env, tenant: Tenant) {
  const body = await readBody(request);
  const channel = body.channel ?? 'whatsapp';
  if (channel !== 'whatsapp' && channel !== 'instagram')
    throw new TrackingInputError('Canal inválido.');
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
    if (!conversation)
      return jsonResponse(
        { error: 'Conversa não encontrada para o perfil do Instagram configurado.' },
        404,
      );
    return testDelivery(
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
  if (!config?.meta_test_event_code)
    throw new TrackingInputError('Salve um Test Event Code antes de testar.');
  if (!config?.meta_dataset_id || !isEncryptedTenantToken(config.meta_access_token_enc)) {
    throw new TrackingInputError('Salve o Dataset ID e o token antes de testar.');
  }
  const conversation = await whatsappCapiTestConversation(env.DB, tenant.id, id);
  if (!conversation) return jsonResponse({ error: 'Conversa não encontrada.' }, 404);
  const event_id = 'pazo_evt_test_' + crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const data = {
    eventTime: now,
    wabaId: tenant.waba_id,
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
  if (candidate.error)
    throw new TrackingInputError(
      'Escolha uma conversa com clique recente ou configure o Page ID para usar o telefone.',
    );
  return testDelivery(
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

function disabled() {
  return jsonResponse(
    { error: 'O módulo de tráfego está desativado.', code: 'MODULE_DISABLED' },
    403,
  );
}

export async function handleTrackingRoutes(
  request: Request,
  env: Env,
  pathname: string,
  tenant: Tenant,
) {
  const method = request.method;
  const webhookRoute = /^\/api\/workspace\/webhooks(?:\/([\w-]+)(\/test)?)?$/.exec(pathname);
  const configRoute = pathname === '/api/workspace/tracking';
  const capiTest = pathname === '/api/workspace/tracking/capi-test';
  if (!configRoute && !capiTest && !webhookRoute) return null;
  if (!parseWorkspaceModules(tenant).tracking) return disabled();

  try {
    if (configRoute && method === 'GET')
      return jsonResponse(await trackingState(env.DB, tenant.id));
    if (configRoute && method === 'PATCH') return await updateTracking(request, env, tenant.id);
    if (capiTest && method === 'POST') return await testMeta(request, env, tenant);
    if (webhookRoute && !webhookRoute[1] && method === 'POST')
      return await saveWebhook(request, env, tenant.id);
    if (webhookRoute?.[1]) {
      const id = webhookRoute[1];
      const webhook = await workspaceWebhook(env.DB, tenant.id, id);
      if (!webhook) return jsonResponse({ error: 'Webhook não encontrado.' }, 404);
      if (!webhookRoute[2] && method === 'PATCH')
        return await saveWebhook(request, env, tenant.id, webhook);
      if (!webhookRoute[2] && method === 'DELETE') {
        await deleteWorkspaceWebhook(env.DB, tenant.id, id);
        return jsonResponse({ success: true });
      }
      if (webhookRoute[2] && method === 'POST') {
        const event_id = 'pazo_evt_test_' + crypto.randomUUID();
        const payload = {
          event: 'webhook.test',
          event_id,
          occurred_at: new Date().toISOString(),
          workspace_id: tenant.id,
          data: { test: true },
        };
        return await testDelivery(env, tenant.id, 'webhook', id, 'webhook.test', event_id, payload);
      }
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  } catch (error) {
    if (error instanceof TrackingInputError) return jsonResponse({ error: error.message }, 400);
    if (error instanceof WebhookDestinationError) {
      return jsonResponse(
        { error: error.message, code: error.code },
        error.code === 'DNS_UNAVAILABLE' ? 503 : 400,
      );
    }
    if (String(error).includes('WORKSPACE_WEBHOOK_LIMIT'))
      return jsonResponse({ error: 'O workspace já possui cinco webhooks.' }, 409);
    if (String(error).includes('tracking_capi_credentials'))
      return jsonResponse({ error: 'Informe o Dataset ID e o token para ativar a CAPI.' }, 400);
    console.error('[TRACKING_API] Não foi possível concluir a operação.');
    return jsonResponse({ error: 'Não foi possível concluir a operação.' }, 500);
  }
}
