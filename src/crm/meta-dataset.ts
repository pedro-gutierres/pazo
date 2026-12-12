import { decryptEncryptedTenantTokenForEnv, getPrimaryMetaAppSecret } from '../account';
import { log } from '../shared/log';
import type { Env } from '../shared/types';
import type { MetaChannel } from './tracking-contract';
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
  encryptedToken: string | null,
): Promise<'granted' | 'missing' | 'unknown'> {
  const appId = env.META_APP_ID?.trim();
  const appSecret = getPrimaryMetaAppSecret(env);
  const token = await decryptEncryptedTenantTokenForEnv(encryptedToken, env);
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
