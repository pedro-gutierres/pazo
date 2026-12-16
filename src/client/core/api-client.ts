import {
  routeUrl,
  type ApiRoute,
  type OptionalArg,
  type RouteAddress,
  type RouteReply,
  type RouteRequest,
} from '../../shared/api-contract';
import { ApiError, apiFetch, handleRevokedResponse } from './fetch';

interface CallOptions {
  /** Slug do negócio capturado pela tela ao abrir (evita confiar na última seleção mutável). */
  workspaceSlug?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  keepalive?: boolean;
  /** Mensagem quando a resposta não explica o que houve. */
  fallbackError?: string;
}

/** O que acompanha a chamada de uma rota: parâmetros, consulta, corpo e opções. */
export type ApiCall<R extends ApiRoute> = OptionalArg<RouteRequest<R> & CallOptions>;

/** Chama uma rota pelo contrato dela. Recusa do servidor vira `ApiError`. */
export async function callApi<R extends ApiRoute>(
  route: R,
  ...[request]: ApiCall<R>
): Promise<RouteReply<R>> {
  const {
    body,
    workspaceSlug,
    headers,
    signal,
    keepalive,
    fallbackError = 'Não foi possível completar a solicitação.',
  } = (request ?? {}) as CallOptions & { body?: unknown };
  const isJson = body !== undefined && !(body instanceof FormData);
  const response = await apiFetch(
    routeUrl(route, ...([request] as unknown as OptionalArg<RouteAddress<R>>)),
    {
      method: route.method,
      body: isJson ? JSON.stringify(body) : (body as FormData | undefined),
      headers: isJson ? { 'content-type': 'application/json', ...headers } : headers,
      workspaceSlug,
      signal,
      keepalive,
    },
  );
  const payload = (await response.json().catch(() => null)) as {
    error?: unknown;
    code?: unknown;
  } | null;
  if (response.ok && payload !== null) return payload as RouteReply<R>;
  const code = typeof payload?.code === 'string' ? payload.code : undefined;
  handleRevokedResponse(response.status, code);
  throw new ApiError(
    typeof payload?.error === 'string' && payload.error ? payload.error : fallbackError,
    response.status,
    code,
    payload,
  );
}
