// Avisos dos serviços de pagamento (hoje, o Mercado Pago). Fica antes da proteção CSRF: quem
// chama é o serviço, e a prova de origem é a assinatura.
import {
  MP_WEBHOOK_PATH,
  receiveMercadoPagoNotice,
  verifyMercadoPagoNotice,
} from '../app/integrations/mercadopago-notices';
import { mercadoPagoNoticeBody } from '../integrations';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const MAX_NOTICE_BYTES = 64 * 1024;

/** `null` fora do endereço dos avisos do Mercado Pago. */
export async function handleMercadoPagoWebhook(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  if (url.pathname !== MP_WEBHOOK_PATH) return null;
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const body = await readJsonBody(request, mercadoPagoNoticeBody, MAX_NOTICE_BYTES);
  const dataId = body.data?.id == null ? null : String(body.data.id);
  if (!(await verifyMercadoPagoNotice(env, request.headers, url.searchParams, dataId)))
    return jsonResponse({ error: 'Assinatura inválida.' }, 401);
  const result = await receiveMercadoPagoNotice(env, body, url.searchParams, ctx);
  return jsonResponse({ ok: true, result });
}
