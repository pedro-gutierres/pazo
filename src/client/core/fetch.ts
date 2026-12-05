import { dashboardContext } from './context';

/** Aplica os cabeçalhos do painel apenas aos endpoints locais da API. */
export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = new URL(request?.url ?? String(input), location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/'))
    return fetch(input, init);

  const headers = new Headers(init?.headers ?? request?.headers);
  if (!headers.has('X-Requested-With')) headers.set('X-Requested-With', 'Pazo');
  if (
    dashboardContext.workspaceSlug &&
    !/^\/api\/(?:overview|team|support)(?:\/|$)/.test(url.pathname) &&
    !headers.has('X-Workspace-Slug')
  ) {
    headers.set('X-Workspace-Slug', dashboardContext.workspaceSlug);
  }
  return fetch(input, { ...init, headers });
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly payload?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Chama a API do painel e devolve o JSON tipado pelo contrato de resposta do domínio. */
export async function apiJson<T>(
  input: RequestInfo | URL,
  init?: RequestInit,
  fallbackError = 'Não foi possível completar a solicitação.',
): Promise<T> {
  const response = await apiFetch(input, init);
  const payload = (await response.json().catch(() => null)) as
    | ({ error?: string; code?: string } & Record<string, unknown>)
    | null;
  if (!response.ok) {
    throw new ApiError(
      typeof payload?.error === 'string' && payload.error ? payload.error : fallbackError,
      response.status,
      typeof payload?.code === 'string' ? payload.code : undefined,
      payload,
    );
  }
  return payload as T;
}
