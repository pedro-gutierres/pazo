import { flushOperationalAlerts } from '../core/operational-alerts';
import type { Env } from '../../shared/types';
import { isWhatsAppAccountError } from './whatsapp';
import {
  updateTenantWhatsAppHealth,
  type WhatsAppHealthConnection,
  type WhatsAppHealthSignal,
} from './whatsapp-health-repo';
import { logError } from '../../shared/log';

export async function recordWhatsAppHealth(
  env: Env,
  connection: WhatsAppHealthConnection,
  signal: WhatsAppHealthSignal,
  reason?: string,
) {
  try {
    const changed = await updateTenantWhatsAppHealth(
      env.DB,
      connection,
      signal,
      new Date().toISOString(),
      reason,
    );
    if (signal === 'disconnected' && changed)
      await flushOperationalAlerts(env, connection.tenant_id);
  } catch (error) {
    logError('WHATSAPP_HEALTH_RECORD_FAILED', {
      tenant_id: connection.tenant_id,
      channel: 'whatsapp',
      error,
      details: { signal },
    });
  }
}

export async function recordWhatsAppFailure(
  env: Env,
  connection: WhatsAppHealthConnection,
  error: unknown,
) {
  if (typeof error !== 'object' || !error) return;
  const { metaCode, metaStatus, name } = error as {
    metaCode?: number;
    metaStatus?: number;
    name?: string;
  };
  if (isWhatsAppAccountError(metaCode, metaStatus)) {
    await recordWhatsAppHealth(
      env,
      connection,
      'disconnected',
      metaCode ? 'meta_' + metaCode : 'meta_auth',
    );
  } else if (
    (metaStatus !== undefined && metaStatus >= 500) ||
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    name === 'TypeError'
  ) {
    await recordWhatsAppHealth(env, connection, 'transient', 'meta_transport');
  }
}

export async function observeWhatsAppSend<T extends string | null>(
  env: Env,
  connection: WhatsAppHealthConnection,
  send: () => Promise<T>,
) {
  let id: T;
  try {
    id = await send();
  } catch (error) {
    await recordWhatsAppFailure(env, connection, error);
    throw error;
  }
  if (id) await recordWhatsAppHealth(env, connection, 'connected');
  return id;
}
