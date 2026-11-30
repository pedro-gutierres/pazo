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

class TrackingInputError extends Error {}

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TrackingInputError('Não foi possível ler os dados enviados.');
  return value as JsonObject;
}

async function readBody(request: Request) {
  try {
    return object(await request.json());
  } catch {
    throw new TrackingInputError('Não foi possível ler os dados enviados.');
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

async function configFor(db: D1Database, tenantId: string) {
  return db
    .prepare('SELECT * FROM workspace_tracking_configs WHERE tenant_id=?1')
    .bind(tenantId)
    .first<WorkspaceTrackingConfig>();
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

const deliveryFields = `id,kind,target_id,event_name,event_id,conversation_id,is_test,status,attempts,http_status,error_code,response_excerpt,created_at,completed_at,
  CASE WHEN kind='meta_capi' THEN coalesce(json_extract(payload_json,'$.channel'),'whatsapp')
    ELSE (SELECT c.channel FROM conversations c WHERE c.tenant_id=integration_deliveries.tenant_id
      AND c.id=integration_deliveries.conversation_id) END AS channel`;

async function trackingState(db: D1Database, tenantId: string) {
  const [config, hooks, deliveries] = await Promise.all([
    configFor(db, tenantId),
    db
      .prepare('SELECT * FROM workspace_webhooks WHERE tenant_id=?1 ORDER BY created_at,id')
      .bind(tenantId)
      .all<WorkspaceWebhook>(),
    db
      .prepare(
        'SELECT ' +
          deliveryFields +
          ' FROM integration_deliveries WHERE tenant_id=?1 ORDER BY created_at DESC,id DESC LIMIT 30',
      )
      .bind(tenantId)
      .all(),
  ]);
  return {
    ...publicConfig(config),
    webhooks: hooks.results.map(publicWebhook),
    deliveries: deliveries.results,
  };
}

async function updateTracking(request: Request, env: Env, tenantId: string) {
  const body = await readBody(request);
  const sets: string[] = [];
  const values: (string | number | null)[] = [tenantId];
  const set = (column: string, value: string | number | null, mergeJson = false) => {
    const parameter = '?' + values.push(value);
    sets.push(column + '=' + (mergeJson ? `json_patch(${column},${parameter})` : parameter));
  };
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
    const config = await configFor(env.DB, tenantId);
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
    if (enabled && !dataset) throw new TrackingInputError('Informe o ID do Dataset do Instagram.');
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
          'Reconecte o Instagram autorizando a permissão de eventos (instagram_manage_events) para ativar o envio à Meta.',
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
  if (sets.length) {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO workspace_tracking_configs(tenant_id) SELECT id FROM tracking_workspaces WHERE id=?1
        ON CONFLICT(tenant_id) DO NOTHING`).bind(tenantId),
      env.DB.prepare(`UPDATE workspace_tracking_configs SET ${sets.join(',')},updated_at=datetime('now')
        WHERE tenant_id=?1 AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=?1)`).bind(
        ...values,
      ),
    ]);
  }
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
  const result = existing
    ? await env.DB.prepare(`UPDATE workspace_webhooks SET
        name=CASE WHEN ?8 THEN ?3 ELSE name END,url=CASE WHEN ?9 THEN ?4 ELSE url END,
        events_json=CASE WHEN ?10 THEN ?5 ELSE events_json END,active=CASE WHEN ?11 THEN ?6 ELSE active END,
        secret_enc=CASE WHEN ?12 THEN ?7 ELSE secret_enc END
        WHERE tenant_id=?1 AND id=?2 AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=?1)`)
        .bind(
          tenantId,
          id,
          name,
          url,
          events,
          active,
          secret,
          'name' in body,
          'url' in body,
          'events' in body,
          'active' in body,
          'secret' in body && body.secret !== '',
        )
        .run()
    : await env.DB.prepare(`INSERT INTO workspace_webhooks(tenant_id,id,name,url,events_json,active,secret_enc)
        SELECT id,?2,?3,?4,?5,?6,?7 FROM tracking_workspaces WHERE id=?1`)
        .bind(tenantId, id, name, url, events, active, secret)
        .run();
  if (!result.meta.changes)
    return jsonResponse({ error: 'O destino mudou ou foi desativado.' }, 409);
  const saved = await env.DB.prepare(
    'SELECT * FROM workspace_webhooks WHERE tenant_id=?1 AND id=?2',
  )
    .bind(tenantId, id)
    .first<WorkspaceWebhook>();
  return saved
    ? jsonResponse(publicWebhook(saved), existing ? 200 : 201)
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
  const inserted =
    await env.DB.prepare(`INSERT INTO integration_deliveries(id,tenant_id,kind,target_id,event_name,event_id,
      conversation_id,payload_json,is_test,next_attempt_at)
      SELECT ?1,id,?3,?4,?5,?6,?7,?8,1,?9 FROM tracking_workspaces WHERE id=?2`)
      .bind(
        id,
        tenantId,
        kind,
        target,
        eventName,
        eventId,
        conversationId,
        JSON.stringify(body),
        Date.now() + 15_000,
      )
      .run();
  if (!inserted.meta.changes) return disabled();
  await processIntegrationDeliveries(env, { deliveryId: id });
  const delivery = await env.DB.prepare(
    'SELECT ' + deliveryFields + ' FROM integration_deliveries WHERE id=?1 AND tenant_id=?2',
  )
    .bind(id, tenantId)
    .first<{ status: string }>();
  return jsonResponse({ success: delivery?.status === 'sent', delivery });
}

async function testMeta(request: Request, env: Env, tenant: Tenant) {
  const body = await readBody(request);
  const channel = body.channel ?? 'whatsapp';
  if (channel !== 'whatsapp' && channel !== 'instagram')
    throw new TrackingInputError('Canal inválido.');
  const id = text(body.conversation_id, 'Conversa', 100);
  const config = await configFor(env.DB, tenant.id);
  if (channel === 'instagram') {
    if (!config?.meta_instagram_dataset_id || !config.meta_instagram_test_event_code) {
      throw new TrackingInputError(
        'Salve o ID do Dataset e o código de evento de teste do Instagram antes de testar.',
      );
    }
    const conversation =
      await env.DB.prepare(`SELECT c.external_contact_id AS igSid,a.external_account_id AS instagramAccountId
      FROM conversations c JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=c.tenant_id
      WHERE c.tenant_id=?1 AND c.id=?2 AND c.channel='instagram' AND a.channel='instagram'
        AND a.status='connected' AND a.access_token_enc IS NOT NULL AND a.external_account_id=?3`)
        .bind(tenant.id, id, config.meta_instagram_account_id)
        .first<{ igSid: string; instagramAccountId: string }>();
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
    throw new TrackingInputError('Salve um código de evento de teste antes de testar.');
  if (!config?.meta_dataset_id || !isEncryptedTenantToken(config.meta_access_token_enc)) {
    throw new TrackingInputError(
      'Salve o ID do Pixel/Dataset e a chave de acesso antes de testar.',
    );
  }
  const conversation =
    await env.DB.prepare(`SELECT COALESCE(wa_contact_phone,external_contact_id) AS contact_phone,ctwa_clid,unixepoch(attributed_at) AS click_time
    FROM conversations WHERE tenant_id=?1 AND channel='whatsapp' AND id=?2`)
      .bind(tenant.id, id)
      .first<{ contact_phone: string; ctwa_clid: string | null; click_time: number | null }>();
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
      'Escolha uma conversa vinda de anúncio recente ou configure o ID da Página do Facebook para usar o telefone.',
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
      const webhook = await env.DB.prepare(
        'SELECT * FROM workspace_webhooks WHERE tenant_id=?1 AND id=?2',
      )
        .bind(tenant.id, id)
        .first<WorkspaceWebhook>();
      if (!webhook) return jsonResponse({ error: 'Webhook não encontrado.' }, 404);
      if (!webhookRoute[2] && method === 'PATCH')
        return await saveWebhook(request, env, tenant.id, webhook);
      if (!webhookRoute[2] && method === 'DELETE') {
        await env.DB.prepare('DELETE FROM workspace_webhooks WHERE tenant_id=?1 AND id=?2')
          .bind(tenant.id, id)
          .run();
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
      return jsonResponse(
        { error: 'Informe o ID do Pixel/Dataset e a chave de acesso para ativar o envio à Meta.' },
        400,
      );
    console.error('[TRACKING_API] Não foi possível concluir a operação.');
    return jsonResponse({ error: 'Não foi possível concluir a operação.' }, 500);
  }
}
