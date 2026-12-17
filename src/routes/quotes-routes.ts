import type { RequestPortalContext } from '../account';
import {
  applyQuoteAction,
  getQuotesAttendanceState,
  listWorkspaceQuotes,
  saveQuotesAttendanceConfig,
  saveQuotesPix,
} from '../app/workspace/quotes';
import { businessVerticals } from '../shared/business-presets';
import { quoteRoutes } from '../shared/quotes-contract';
import type { Env } from '../shared/types';
import { assertModuleEnabled, requireWorkspaceAuth, requireWorkspaceManager } from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

export async function handleQuotesRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute(quoteRoutes, request, url);
  if (unmatched) return unmatched;
  const reading = matchRoute(quoteRoutes.attendance, request, url);
  const saving = matchRoute(quoteRoutes.saveAttendance, request, url);
  const savingPix = matchRoute(quoteRoutes.savePix, request, url);
  const { tenant } =
    reading || saving || savingPix
      ? await requireWorkspaceManager(request, env, portal)
      : await requireWorkspaceAuth(request, env, portal);
  assertModuleEnabled(
    businessVerticals(tenant).includes('quotes'),
    'Este negócio não trabalha com orçamentos.',
  );

  if (reading)
    return routeResponse(quoteRoutes.attendance, await getQuotesAttendanceState(env.DB, tenant.id));
  if (saving) {
    const body = await readRouteBody(quoteRoutes.saveAttendance, request);
    const attendance = await saveQuotesAttendanceConfig(env.DB, tenant.id, body);
    return routeResponse(quoteRoutes.saveAttendance, { attendance });
  }
  if (savingPix) {
    const body = await readRouteBody(quoteRoutes.savePix, request);
    const attendance = await saveQuotesPix(env.DB, tenant.id, body);
    return routeResponse(quoteRoutes.savePix, { attendance });
  }
  const acted = matchRoute(quoteRoutes.act, request, url);
  if (acted) {
    const body = await readRouteBody(quoteRoutes.act, request);
    return routeResponse(quoteRoutes.act, await applyQuoteAction(env, tenant.id, acted.id, body));
  }
  return routeResponse(quoteRoutes.list, await listWorkspaceQuotes(env.DB, tenant.id));
}
