import { getPrimaryMetaAppSecret } from '../account';
import { log } from '../shared/log';
import { decryptEncryptedTenantTokenForEnv, resolveTenantAccessToken } from '../account';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';
import type {
  MetaChannel,
  MetaChannelState,
  MetaConnectionTrackingState,
  WorkspaceTrackingConfig,
} from './tracking-contract';
import { saveChannelDataset, type ConnectedTrackingAccountRow } from './tracking-settings-repo';
import type { IntegrationFetch } from './webhook-destination';

/** Permissão que a chave da conexão precisa ter para mandar avisos de cada canal. */
export const metaEventsScope: Record<MetaChannel, string> = {
  whatsapp: 'whatsapp_business_manage_events',
  instagram: 'instagram_manage_events',
};

export function graphUrl(env: Env, path: string) {
  return `https://graph.facebook.com/${env.GRAPH_VERSION || 'v26.0'}/${path}`;
}

interface GraphError {
  code?: number;
  error_subcode?: number;
  is_transient?: boolean;
  message?: string;
  error_user_msg?: string;
}

/** Explicação da Meta para pessoas (`error_user_msg`) ou, sem ela, a mensagem genérica. */
export function graphErrorText(error: GraphError | undefined, fallback: string) {
  const detail = error && [error.code, error.error_subcode].filter(Number.isInteger).join('/');
  const message =
    typeof error?.error_user_msg === 'string'
      ? error.error_user_msg
      : typeof error?.message === 'string'
        ? error.message
        : fallback;
  return (detail ? 'Meta ' + detail + ' — ' : '') + message;
}

/**
 * Confere se a chave da conexão tem a permissão de eventos do canal. Devolve `unknown` quando a
 * Meta não respondeu, para a tela não pedir reconexão por uma falha de rede.
 */
export async function metaEventsPermission(
  env: Env,
  channel: MetaChannel,
  token: string | null,
): Promise<'granted' | 'missing' | 'unknown'> {
  const appId = env.META_APP_ID?.trim();
  const appSecret = getPrimaryMetaAppSecret(env);
  const scope = metaEventsScope[channel];
  const reject = (reason: string, error?: unknown) => {
    log('warn', 'META_EVENTS_PERMISSION_MISSING', {
      channel,
      details: { reason },
      ...(error === undefined ? {} : { error }),
    });
    return 'missing' as const;
  };
  if (!appId || !appSecret || !token) return reject('missing_credentials');
  const url = new URL(graphUrl(env, 'debug_token'));
  url.searchParams.set('input_token', token);
  try {
    const response = await fetch(url.href, {
      headers: { authorization: `Bearer ${appId}|${appSecret}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      log('warn', 'META_EVENTS_PERMISSION_UNKNOWN', {
        channel,
        details: { status: response.status },
      });
      return 'unknown';
    }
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
    return data.scopes?.includes(scope) === true ||
      data.granular_scopes?.some((grant) => grant.scope === scope) === true
      ? 'granted'
      : reject('scope_not_granted');
  } catch (error) {
    log('warn', 'META_EVENTS_PERMISSION_UNKNOWN', { channel, error });
    return 'unknown';
  }
}

export type DatasetResult =
  | { ok: true; id: string }
  | { ok: false; status: number; error: string; retry: boolean };

/**
 * Pede à Meta o conjunto de dados da conta (WABA ou perfil do Instagram). A Meta cria um na
 * primeira vez e devolve o mesmo nas seguintes, então a chamada pode ser repetida sem risco.
 */
export async function requestChannelDataset(
  env: Env,
  account: string,
  token: string,
  request: IntegrationFetch,
  signal: AbortSignal,
): Promise<DatasetResult> {
  const response = await request(graphUrl(env, encodeURIComponent(account) + '/dataset'), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
    signal,
    redirect: 'manual',
  });
  let body: { id?: unknown; error?: GraphError } = {};
  try {
    body = (await response.json()) ?? {};
  } catch {}
  if (response.ok && typeof body.id === 'string' && /^\d{1,40}$/.test(body.id)) {
    return { ok: true, id: body.id };
  }
  return {
    ok: false,
    status: response.status,
    error: graphErrorText(body.error, 'A Meta não devolveu o conjunto de dados.'),
    retry: response.status === 429 || response.status >= 500 || body.error?.is_transient === true,
  };
}

/** Confere se a chave colada abre o pixel informado e devolve o nome dele. */
export async function readCustomPixel(env: Env, datasetId: string, token: string) {
  const url = new URL(graphUrl(env, encodeURIComponent(datasetId)));
  url.searchParams.set('fields', 'id,name');
  const response = await fetch(url.href, {
    headers: { authorization: 'Bearer ' + token },
    redirect: 'manual',
    signal: AbortSignal.timeout(8_000),
  });
  let body: { id?: unknown; name?: unknown; error?: GraphError } = {};
  try {
    body = (await response.json()) ?? {};
  } catch {}
  if (response.ok && body.id === datasetId) {
    return { ok: true as const, name: typeof body.name === 'string' ? body.name : null };
  }
  return { ok: false as const, status: response.status };
}

interface ChannelConnection {
  accountId: number;
  connectionVersion: number;
  account: string;
  token: string;
}

async function resolveConnectionCredentials(
  env: Env,
  row: ConnectedTrackingAccountRow,
): Promise<ChannelConnection | null> {
  const account = row.channel === 'whatsapp' ? row.waba_id?.trim() : row.external_account_id;
  if (!account) return null;
  const token =
    row.channel === 'whatsapp'
      ? await resolveTenantAccessToken({ access_token_enc: row.access_token_enc }, env)
      : await decryptEncryptedTenantTokenForEnv(row.access_token_enc, env);
  return token
    ? {
        accountId: row.channel_account_id,
        connectionVersion: row.connection_version,
        account,
        token,
      }
    : null;
}

async function ensureChannelDataset(
  env: Env,
  tenantId: string,
  channel: MetaChannel,
  connection: ChannelConnection,
): Promise<string | null> {
  try {
    const dataset = await requestChannelDataset(
      env,
      connection.account,
      connection.token,
      fetch,
      AbortSignal.timeout(8_000),
    );
    if (dataset.ok) {
      await saveChannelDataset(
        env.DB,
        tenantId,
        channel,
        connection.account,
        dataset.id,
        connection.accountId,
        connection.connectionVersion,
      );
      return dataset.id;
    }
    logError('META_DATASET_UNAVAILABLE', {
      tenant_id: tenantId,
      channel,
      details: { status: dataset.status, error: dataset.error },
    });
    return null;
  } catch (error) {
    logError('META_DATASET_UNAVAILABLE', { tenant_id: tenantId, channel, error });
    return null;
  }
}

/** Situação de cada conta conectada na tela (deduplica consulta de dataset por WABA/perfil). */
export async function evaluateConnectionTracking(
  env: Env,
  tenantId: string,
  rows: ConnectedTrackingAccountRow[],
  config: WorkspaceTrackingConfig | null,
): Promise<MetaConnectionTrackingState[]> {
  const datasetCache = new Map<string, string | null>();
  const results: MetaConnectionTrackingState[] = [];
  for (const row of rows) {
    const push = (enabled: boolean, status: MetaConnectionTrackingState['status']) =>
      results.push({
        channel_account_id: row.channel_account_id,
        channel: row.channel,
        label: row.label,
        enabled,
        status,
      });
    if (row.enabled === 0) {
      push(false, 'off');
      continue;
    }
    const conn = await resolveConnectionCredentials(env, row);
    if (!conn) {
      push(true, 'not_connected');
      continue;
    }
    if (config?.meta_custom_dataset_id) {
      push(true, 'ready');
      continue;
    }
    const permission = await metaEventsPermission(env, row.channel, conn.token);
    if (permission === 'missing') {
      push(true, 'needs_reconnect');
      continue;
    }
    if (permission === 'granted' && row.dataset_account !== conn.account) {
      const key = `${row.channel}:${conn.account}`;
      if (datasetCache.has(key)) {
        const cached = datasetCache.get(key);
        if (cached)
          await saveChannelDataset(
            env.DB,
            tenantId,
            row.channel,
            conn.account,
            cached,
            conn.accountId,
            conn.connectionVersion,
          );
      } else {
        datasetCache.set(key, await ensureChannelDataset(env, tenantId, row.channel, conn));
      }
    }
    push(true, 'ready');
  }
  return results;
}

export function summarizeChannelState(
  connections: MetaConnectionTrackingState[],
  channel: MetaChannel,
): MetaChannelState {
  const items = connections.filter((item) => item.channel === channel);
  if (!items.length) return { enabled: true, status: 'not_connected' };
  const enabled = items.some((item) => item.enabled);
  if (!enabled) return { enabled: false, status: 'off' };
  if (items.some((item) => item.status === 'ready')) return { enabled: true, status: 'ready' };
  if (items.some((item) => item.status === 'needs_reconnect'))
    return { enabled: true, status: 'needs_reconnect' };
  return { enabled: true, status: 'not_connected' };
}
