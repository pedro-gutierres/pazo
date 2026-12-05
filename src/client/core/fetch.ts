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
