import { apiFetch } from '../core/fetch';
import { billingWorkspaceSlug } from '../core/state';

/**
 * Chamada da cobrança. O plano é do titular: na Conta, sem negócio aberto, qualquer negócio
 * dele serve de endereço para o servidor encontrar a assinatura.
 */
export function billingFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const slug = billingWorkspaceSlug();
  if (slug && !headers.has('X-Workspace-Slug')) headers.set('X-Workspace-Slug', slug);
  return apiFetch(input, { ...init, headers });
}

export async function billingPost<T = Record<string, unknown>>(
  path: string,
  body: unknown,
): Promise<T> {
  const response = await billingFetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as { error?: string; code?: string } & T;
  if (!response.ok) {
    throw Object.assign(new Error(result.error || 'Não foi possível preparar o pagamento.'), {
      code: result.code,
    });
  }
  return result;
}
