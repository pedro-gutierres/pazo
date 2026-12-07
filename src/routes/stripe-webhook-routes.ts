import { ingestStripeWebhook } from '../billing';
import { jsonResponse } from '../shared/http';
import type { Env } from '../shared/types';

export async function handleStripeWebhookRoute(
  request: Request,
  env: Env,
  ctx?: ExecutionContext,
): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const raw = await request.text();
  return jsonResponse(
    await ingestStripeWebhook(raw, request.headers.get('Stripe-Signature'), env, ctx),
  );
}
