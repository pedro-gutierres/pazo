import {
  adminBillingRoutes,
  getAdminBillingOverview,
  publishOffer,
  resolveBillingReview,
  startOfferMigration,
} from '../billing';
import { AppError } from '../shared/errors';
import type { Env } from '../shared/types';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

const noStore = { 'Cache-Control': 'no-store' };

/** Quem chama já conferiu que é a administração da plataforma. */
export async function handleAdminBillingRoutes(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const routes = adminBillingRoutes;
  const unmatched = unmatchedRoute(routes, request, url);
  if (unmatched) return unmatched;
  if (matchRoute(routes.overview, request, url))
    return routeResponse(routes.overview, await getAdminBillingOverview(env.DB), 200, noStore);
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    throw new AppError(415, undefined, 'Envie os dados em JSON.');
  if (matchRoute(routes.publishOffer, request, url)) {
    const body = await readRouteBody(routes.publishOffer, request);
    return routeResponse(routes.publishOffer, await publishOffer(env, body), 201, noStore);
  }
  if (matchRoute(routes.startMigration, request, url)) {
    const body = await readRouteBody(routes.startMigration, request);
    return routeResponse(routes.startMigration, await startOfferMigration(env, body), 201, noStore);
  }
  const { id } = await readRouteBody(routes.resolveReview, request);
  return routeResponse(routes.resolveReview, await resolveBillingReview(env, id), 200, noStore);
}
