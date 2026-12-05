export async function authRequest<T>(url: string, body?: Record<string, unknown>) {
  const response = await fetch(
    url,
    body
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-Requested-With': 'Pazo' },
          body: JSON.stringify(body),
        }
      : undefined,
  );
  return { response, data: (await response.json()) as T };
}

export type AuthResult = { error?: string; redirect?: string };
