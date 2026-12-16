import { getDotPath, safeParse, type InferOutput } from 'valibot';
import {
  matchRoutePath,
  type ApiRoute,
  type RouteParams,
  type RouteReply,
  type RouteSchema,
} from '../shared/api-contract';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody, readOptionalJsonBody } from '../shared/http';

// Lado do servidor do contrato de rotas (`src/shared/api-contract.ts`).

type WithBody = ApiRoute & { readonly body: RouteSchema };
type WithQuery = ApiRoute & { readonly query: RouteSchema };

/** Devolve os parâmetros do caminho quando método e endereço são desta rota. */
export function matchRoute<R extends ApiRoute>(
  route: R,
  request: Request,
  url: URL,
): RouteParams<R> | null {
  if (request.method !== route.method) return null;
  return matchRoutePath(route.path, url.pathname) as RouteParams<R> | null;
}

/** Lê um ID numérico do caminho. */
export function readIdParam(value: string, message: string): number {
  const id = /^\d+$/.test(value) ? Number(value) : 0;
  if (!Number.isSafeInteger(id) || id < 1) throw new AppError(400, undefined, message);
  return id;
}

export function readRouteQuery<R extends WithQuery>(route: R, url: URL): InferOutput<R['query']> {
  // Chave repetida vale pelo primeiro valor, como em `searchParams.get`.
  const input = Object.fromEntries([...url.searchParams].reverse());
  const result = safeParse(route.query, input, { abortEarly: true });
  if (result.success) return result.output as InferOutput<R['query']>;
  const field = getDotPath(result.issues[0]);
  throw new AppError(
    400,
    'INVALID_QUERY',
    field ? `Confira o campo “${field}”.` : 'O endereço da consulta tem formato inválido.',
  );
}

export function readRouteBody<R extends WithBody>(
  route: R,
  request: Request,
): Promise<InferOutput<R['body']>> {
  return readJsonBody(request, route.body, route.bodyLimit) as Promise<InferOutput<R['body']>>;
}

/** Para rotas em que o corpo pode faltar; sem corpo, devolve `undefined`. */
export function readOptionalRouteBody<R extends WithBody>(
  route: R,
  request: Request,
): Promise<InferOutput<R['body']> | undefined> {
  return readOptionalJsonBody(request, route.body, route.bodyLimit) as Promise<
    InferOutput<R['body']> | undefined
  >;
}

/** Responde no formato que o contrato promete ao painel. */
export function routeResponse<R extends ApiRoute>(
  _route: R,
  data: RouteReply<R>,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return jsonResponse(data, status, headers);
}

type RouteGroup = Record<string, ApiRoute>;

/**
 * Pedido fora das rotas do grupo: 405 quando o endereço existe com outro método, 404 quando não
 * existe. Devolve `null` quando alguma rota atende. Passe vários grupos como lista: juntá-los num
 * objeto só esconderia rotas com o mesmo nome.
 */
export function unmatchedRoute(
  routes: RouteGroup | RouteGroup[],
  request: Request,
  url: URL,
): Response | null {
  const sameAddress = [routes]
    .flat()
    .flatMap((group) => Object.values(group))
    .filter((route) => matchRoutePath(route.path, url.pathname));
  if (sameAddress.some((route) => route.method === request.method)) return null;
  return sameAddress.length
    ? jsonResponse({ error: 'Método não permitido.' }, 405)
    : jsonResponse({ error: 'Rota não encontrada.' }, 404);
}
