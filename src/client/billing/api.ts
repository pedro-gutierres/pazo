import { apiFetch } from '../core/fetch';
export async function billingPost<T = Record<string, unknown>>(
  path: string,
  body: unknown,
): Promise<T> {
  const response = await apiFetch(path, {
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
