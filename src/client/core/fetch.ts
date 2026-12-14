import { accountOverviewPath } from '../../shared/dashboard-navigation';
import { dashboardContext } from './context';
import { clearAllPendingEdits } from './pending-edits';
import { clearWorkspaceMemory, currentAccess } from './state';

export type ApiFetchInit = RequestInit & {
  /** Slug do negócio capturado pela tela ao abrir (evita confiar na última seleção mutável). */
  workspaceSlug?: string;
};

let revocationRedirecting = false;

/** Captura o identificador do negócio aberto neste contexto de aba. */
export function capturedWorkspaceSlug(): string {
  return dashboardContext.workspaceSlug || '';
}

/** Aplica os cabeçalhos do painel apenas aos endpoints locais da API. */
export function apiFetch(input: RequestInfo | URL, init?: ApiFetchInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = new URL(request?.url ?? String(input), location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/'))
    return fetch(input, init);

  const headers = new Headers(init?.headers ?? request?.headers);
  if (!headers.has('X-Requested-With')) headers.set('X-Requested-With', 'Pazo');
  const workspaceSlug = init?.workspaceSlug ?? dashboardContext.workspaceSlug;
  if (
    workspaceSlug &&
    !/^\/api\/(?:overview|team|support)(?:\/|$)/.test(url.pathname) &&
    !headers.has('X-Workspace-Slug')
  ) {
    headers.set('X-Workspace-Slug', workspaceSlug);
  }
  const { workspaceSlug: _ignored, ...rest } = init ?? {};
  return fetch(input, { ...rest, headers });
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

/**
 * Trata revogação de acesso em aba aberta: limpa memória e volta ao portal permitido,
 * sem confundir com indisponibilidade transitória (5xx ou erro de rede).
 */
export function handleRevokedResponse(status: number, code?: string, workspaceCheck = false) {
  if (revocationRedirecting) return true;
  const teamRevoked = status === 401 && code === 'TEAM_ACCESS_REVOKED';
  const workspaceRevoked =
    status === 403 &&
    (code === 'WORKSPACE_ACCESS_REVOKED' ||
      (workspaceCheck && dashboardContext.portal?.kind === 'team' && code === 'ACCESS_DENIED'));
  if (!teamRevoked && !workspaceRevoked) return false;
  revocationRedirecting = true;
  clearAllPendingEdits();
  clearWorkspaceMemory();
  currentAccess.value = null;
  location.href = teamRevoked ? '/login' : accountOverviewPath(dashboardContext.userSlug);
  return true;
}

/** Chama a API do painel e devolve o JSON tipado pelo contrato de resposta do domínio. */
export async function apiJson<T>(
  input: RequestInfo | URL,
  init?: ApiFetchInit,
  fallbackError = 'Não foi possível completar a solicitação.',
): Promise<T> {
  const response = await apiFetch(input, init);
  const payload = (await response.json().catch(() => null)) as
    | ({ error?: string; code?: string } & Record<string, unknown>)
    | null;
  if (!response.ok) {
    const code = typeof payload?.code === 'string' ? payload.code : undefined;
    handleRevokedResponse(response.status, code);
    throw new ApiError(
      typeof payload?.error === 'string' && payload.error ? payload.error : fallbackError,
      response.status,
      code,
      payload,
    );
  }
  return payload as T;
}
