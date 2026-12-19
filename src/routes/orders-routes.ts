import type { RequestPortalContext } from '../account';
import {
  advanceOrderStatus,
  createManualOrder,
  getOrdersAttendanceState,
  listMenuOptionGroups,
  listOrdersDeliveryZones,
  listWorkspaceOrders,
  removeMenuOptionGroup,
  removeOrdersDeliveryZone,
  saveMenuOptionGroup,
  saveOrdersAttendanceConfig,
  saveOrdersDeliveryZone,
  saveOrdersPix,
} from '../app/workspace/orders';
import { businessVerticals } from '../shared/business-presets';
import { orderRoutes, orderSettingsRoutes } from '../shared/orders-contract';
import type { Env } from '../shared/types';
import {
  assertModuleEnabled,
  requireWorkspaceAuth,
  requireWorkspaceManager,
  type WorkspaceRouteContext,
} from './route-auth';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

export async function handleOrdersRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute([orderRoutes, orderSettingsRoutes], request, url);
  if (unmatched) return unmatched;
  // Uma região ou opção com ID "status" continua sendo configuração.
  const isSettings = Object.values(orderSettingsRoutes).some((route) =>
    matchRoute(route, request, url),
  );
  // Quem atende também vê as regiões de entrega, para anotar pedido.
  const operational = !isSettings || matchRoute(orderSettingsRoutes.listZones, request, url);
  const auth = operational
    ? await requireWorkspaceAuth(request, env, portal)
    : await requireWorkspaceManager(request, env, portal);
  assertModuleEnabled(
    businessVerticals(auth.tenant).includes('orders'),
    'Pedidos não está ativo neste negócio.',
  );
  return isSettings
    ? handleSettings(request, env, url, auth.tenant)
    : handleOrders(request, env, url, auth);
}

async function handleOrders(
  request: Request,
  env: Env,
  url: URL,
  { tenant, user }: Pick<WorkspaceRouteContext, 'tenant' | 'user'>,
): Promise<Response> {
  const advanced = matchRoute(orderRoutes.setStatus, request, url);
  if (advanced) {
    const { status } = await readRouteBody(orderRoutes.setStatus, request);
    const order = await advanceOrderStatus(env.DB, tenant.id, advanced.id, status, user.id);
    return routeResponse(orderRoutes.setStatus, { order });
  }
  if (matchRoute(orderRoutes.create, request, url)) {
    const body = await readRouteBody(orderRoutes.create, request);
    const order = await createManualOrder(env.DB, tenant.id, body);
    return routeResponse(orderRoutes.create, { order }, 201);
  }
  const { status } = readRouteQuery(orderRoutes.list, url);
  return routeResponse(orderRoutes.list, await listWorkspaceOrders(env.DB, tenant.id, status));
}

async function handleSettings(
  request: Request,
  env: Env,
  url: URL,
  tenant: WorkspaceRouteContext['tenant'],
): Promise<Response> {
  const routes = orderSettingsRoutes;
  const db = env.DB;
  if (matchRoute(routes.attendance, request, url))
    return routeResponse(
      routes.attendance,
      await getOrdersAttendanceState(db, tenant.id, tenant.niche_template),
    );
  if (matchRoute(routes.saveAttendance, request, url)) {
    const body = await readRouteBody(routes.saveAttendance, request);
    const attendance = await saveOrdersAttendanceConfig(db, tenant.id, body, tenant.niche_template);
    return routeResponse(routes.saveAttendance, { attendance });
  }

  if (matchRoute(routes.savePix, request, url)) {
    const body = await readRouteBody(routes.savePix, request);
    const attendance = await saveOrdersPix(db, tenant.id, tenant.niche_template, body);
    return routeResponse(routes.savePix, { attendance });
  }

  if (matchRoute(routes.listZones, request, url))
    return routeResponse(routes.listZones, { zones: await listOrdersDeliveryZones(db, tenant.id) });
  if (matchRoute(routes.createZone, request, url)) {
    const body = await readRouteBody(routes.createZone, request);
    const zone = await saveOrdersDeliveryZone(db, tenant.id, body);
    return routeResponse(routes.createZone, { zone }, 201);
  }
  const zoneUpdate = matchRoute(routes.updateZone, request, url);
  if (zoneUpdate) {
    const body = await readRouteBody(routes.updateZone, request);
    const zone = await saveOrdersDeliveryZone(db, tenant.id, body, zoneUpdate.id);
    return routeResponse(routes.updateZone, { zone });
  }
  const zoneRemoval = matchRoute(routes.removeZone, request, url);
  if (zoneRemoval)
    return routeResponse(
      routes.removeZone,
      await removeOrdersDeliveryZone(db, tenant.id, zoneRemoval.id),
    );

  if (matchRoute(routes.createOptions, request, url)) {
    const body = await readRouteBody(routes.createOptions, request);
    const group = await saveMenuOptionGroup(db, tenant.id, body);
    return routeResponse(routes.createOptions, { group }, 201);
  }
  const optionsUpdate = matchRoute(routes.updateOptions, request, url);
  if (optionsUpdate) {
    const body = await readRouteBody(routes.updateOptions, request);
    const group = await saveMenuOptionGroup(db, tenant.id, body, optionsUpdate.id);
    return routeResponse(routes.updateOptions, { group });
  }
  const optionsRemoval = matchRoute(routes.removeOptions, request, url);
  if (optionsRemoval)
    return routeResponse(
      routes.removeOptions,
      await removeMenuOptionGroup(db, tenant.id, optionsRemoval.id),
    );
  const itemId = readRouteQuery(routes.listOptions, url).catalog_item_id?.trim() || undefined;
  return routeResponse(routes.listOptions, {
    groups: await listMenuOptionGroups(db, tenant.id, itemId),
  });
}
