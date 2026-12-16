import * as v from 'valibot';
import type { BaseIssue, BaseSchema, InferInput } from 'valibot';

// Contrato de uma rota da API: método, caminho, consulta, corpo e resposta num lugar só. Cada
// domínio declara as suas rotas no próprio `*-contract.ts`; `src/routes/` e o painel usam a mesma
// declaração. Roda no painel e no Worker: não importe nada que dependa do Worker.

export type RouteSchema = BaseSchema<unknown, unknown, BaseIssue<unknown>>;

declare const responseType: unique symbol;
export interface ResponseType<T> {
  readonly [responseType]?: T;
}

/** Declara o tipo da resposta de uma rota. Só existe para o TypeScript. */
export const responseOf = <T>(): ResponseType<T> => ({});

type ParamNames<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamNames<Rest>
  : Path extends `${string}:${infer Name}`
    ? Name
    : never;

export interface ApiRoute<
  Path extends string = string,
  Query extends RouteSchema | undefined = RouteSchema | undefined,
  Body extends RouteSchema | undefined = RouteSchema | undefined,
  Multipart extends boolean = boolean,
  Res = unknown,
> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Parâmetros com dois-pontos: `/api/team/members/:memberId`. */
  readonly path: Path;
  readonly query: Query;
  readonly body: Body;
  /** A rota recebe arquivo em `multipart/form-data`, no lugar do JSON ou além dele. */
  readonly multipart: Multipart;
  /** Tamanho máximo do corpo JSON, em bytes. */
  readonly bodyLimit: number;
  readonly response: ResponseType<Res>;
}

export type RouteParams<R> = R extends { readonly path: infer Path extends string }
  ? { [Name in ParamNames<Path>]: string }
  : never;

export type RouteReply<R> = R extends { readonly response: ResponseType<infer Res> } ? Res : never;

const DEFAULT_BODY_LIMIT = 32 * 1024;

export function defineRoute<
  const Path extends `/api/${string}`,
  Res,
  Query extends RouteSchema | undefined = undefined,
  Body extends RouteSchema | undefined = undefined,
  const Multipart extends boolean = false,
>(route: {
  method: ApiRoute['method'];
  path: Path;
  query?: Query;
  body?: Body;
  multipart?: Multipart;
  bodyLimit?: number;
  response: ResponseType<Res>;
}): ApiRoute<Path, Query, Body, Multipart, Res> {
  return {
    method: route.method,
    path: route.path,
    query: route.query as Query,
    body: route.body as Body,
    multipart: (route.multipart ?? false) as Multipart,
    bodyLimit: route.bodyLimit ?? DEFAULT_BODY_LIMIT,
    response: route.response,
  };
}

/** Número inteiro a partir de 1 na consulta: página, tamanho de página ou ID. */
export const positiveIntegerQuery = v.pipe(
  v.string(),
  v.trim(),
  v.regex(/^\d{1,15}$/),
  v.transform(Number),
  v.minValue(1),
);

/** Na URL tudo vira texto: campo de texto livre também aceita número e booleano. */
type QueryValues<Input> = {
  [Key in keyof Input]: string extends NonNullable<Input[Key]>
    ? string | number | boolean | Extract<Input[Key], undefined>
    : Input[Key];
};

type NoKeys = Record<never, never>;
type OptionalIfEmpty<Key extends string, Value> = NoKeys extends Value
  ? { [K in Key]?: Value }
  : { [K in Key]: Value };

type ParamsOption<R extends ApiRoute> = [ParamNames<R['path']>] extends [never]
  ? NoKeys
  : { params: Record<ParamNames<R['path']>, string | number> };

type QueryOption<R extends ApiRoute> = R['query'] extends RouteSchema
  ? OptionalIfEmpty<'query', QueryValues<InferInput<R['query']>>>
  : NoKeys;

type BodyInput<R extends ApiRoute> =
  | (R['body'] extends RouteSchema ? InferInput<R['body']> : never)
  | (R['multipart'] extends true ? FormData : never);

type BodyOption<R extends ApiRoute> = [BodyInput<R>] extends [never]
  ? NoKeys
  : undefined extends BodyInput<R>
    ? { body?: BodyInput<R> }
    : { body: BodyInput<R> };

export type RouteAddress<R extends ApiRoute> = ParamsOption<R> & QueryOption<R>;
export type RouteRequest<R extends ApiRoute> = RouteAddress<R> & BodyOption<R>;

/** Argumento que pode faltar quando a rota não exige nada. */
export type OptionalArg<T> = NoKeys extends T ? [value?: T] : [value: T];

/** Monta o endereço da rota, com parâmetros escapados. Valor `undefined` fica de fora. */
export function routeUrl<R extends ApiRoute>(
  route: R,
  ...[address]: OptionalArg<RouteAddress<R>>
): string {
  const { params = {}, query = {} } = (address ?? {}) as {
    params?: Record<string, string | number>;
    query?: Record<string, string | number | boolean | undefined>;
  };
  const path = route.path.replace(/:(\w+)/g, (_, name: string) =>
    encodeURIComponent(String(params[name])),
  );
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query))
    if (value !== undefined) search.set(key, String(value));
  return search.size ? `${path}?${search}` : path;
}

/** Devolve os parâmetros do caminho, ou `null` quando ele não é desta rota. */
export function matchRoutePath(pattern: string, pathname: string): Record<string, string> | null {
  const expected = pattern.split('/');
  const received = pathname.split('/');
  if (expected.length !== received.length) return null;
  const params: Record<string, string> = {};
  for (const [index, part] of expected.entries()) {
    const value = received[index] ?? '';
    if (!part.startsWith(':')) {
      if (part !== value) return null;
      continue;
    }
    if (!value) return null;
    try {
      params[part.slice(1)] = decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  return params;
}
