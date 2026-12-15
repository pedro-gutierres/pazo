// Aviso recebido do Mercado Pago: assinatura conferida antes de qualquer gravação, repetição
// descartada pelo índice único e tratamento logo em seguida (o cron retoma o que falhar).
import {
  connectionsForExternalAccount,
  markIntegrationNeedsReconnect,
  parseMercadoPagoNotice,
  processIntegrationEvent,
  recordIntegrationEvent,
  verifyMercadoPagoSignature,
} from '../../integrations';
import { logInfo } from '../../shared/log';
import type { Env } from '../../shared/types';
import { integrationEventHandler } from './integrations-processing';

export const MP_WEBHOOK_PATH = '/integrations/mercadopago/webhook';

/** Confere a assinatura do aviso; sem ela nada é gravado. */
export async function verifyMercadoPagoNotice(
  env: Env,
  headers: Headers,
  query: URLSearchParams,
  bodyDataId: string | null,
  now = Date.now(),
): Promise<boolean> {
  return verifyMercadoPagoSignature({
    secret: env.MP_WEBHOOK_SECRET,
    signature: headers.get('x-signature'),
    requestId: headers.get('x-request-id'),
    dataId: query.get('data.id') ?? bodyDataId,
    now,
  });
}

/** Grava e trata o aviso já assinado. Aviso de outro tipo ou de conta sem ligação é ignorado. */
export async function receiveMercadoPagoNotice(
  env: Env,
  body: unknown,
  query: URLSearchParams,
  ctx?: ExecutionContext,
  now = Date.now(),
): Promise<'recorded' | 'duplicate' | 'ignored'> {
  const notice = parseMercadoPagoNotice(body, query);
  if (!notice) return 'ignored';
  if (notice.kind === 'deauthorized') {
    // Os tokens já não valem: cada negócio ligado a essa conta vê o pedido de reconectar.
    const connections = await connectionsForExternalAccount(env.DB, 'mercadopago', notice.sellerId);
    for (const connection of connections)
      await markIntegrationNeedsReconnect(env.DB, connection, 'MP_DEAUTHORIZED', now);
    logInfo('MP_DEAUTHORIZED', { details: { connections: connections.length } });
    return connections.length ? 'recorded' : 'ignored';
  }
  const [connection] = await connectionsForExternalAccount(env.DB, 'mercadopago', notice.sellerId);
  if (!connection) {
    logInfo('MP_NOTICE_WITHOUT_CONNECTION', { details: { kind: notice.kind } });
    return 'ignored';
  }
  const recorded = await recordIntegrationEvent(
    env.DB,
    {
      provider: 'mercadopago',
      externalEventId: notice.eventId,
      kind: notice.kind,
      resourceId: notice.resourceId,
      tenantId: connection.tenant_id,
      connectionId: connection.id,
    },
    now,
  );
  if (recorded.duplicate) return 'duplicate';
  const work = processIntegrationEvent(env.DB, recorded.id, integrationEventHandler(env));
  if (ctx) ctx.waitUntil(work);
  else await work;
  return 'recorded';
}
