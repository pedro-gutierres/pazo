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
} from '../app/orders';
import { requireSession } from '../app/workspace-session';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import {
  deliveryZoneBody,
  manualOrderBody,
  optionGroupBody,
  ORDER_STATUSES,
  ordersAttendanceBody,
  orderStatusBody,
  type OrderStatus,
} from '../shared/orders-contract';
import { businessVerticals } from '../shared/business-presets';
import type { Env, Tenant } from '../shared/types';

const BODY_LIMIT = 64 * 1024;

function ensureOrdersEnabled(tenant: Tenant) {
  if (!businessVerticals(tenant).includes('orders')) {
    throw new AppError(403, undefined, 'Pedidos não está ativo neste negócio.');
  }
}

function ensureManager(canManage: boolean) {
  if (!canManage) {
    throw new AppError(403, undefined, 'Acesso exclusivo à administração do negócio.');
  }
}

export async function handleOrdersRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const path = url.pathname;
  if (path !== '/api/orders' && !path.startsWith('/api/orders/')) return null;

  const { tenant, user, canManageWorkspace } = await requireSession(request, env, portal);
  ensureOrdersEnabled(tenant);
  const method = request.method;

  if (path === '/api/orders/attendance') {
    if (method === 'GET') {
      return jsonResponse(await getOrdersAttendanceState(env.DB, tenant.id, tenant.niche_template));
    }
    if (method === 'PUT') {
      ensureManager(canManageWorkspace);
      const body = await readJsonBody(request, ordersAttendanceBody, BODY_LIMIT);
      const attendance = await saveOrdersAttendanceConfig(env.DB, tenant.id, body);
      return jsonResponse({ attendance });
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  if (path === '/api/orders/zones') {
    if (method === 'GET') {
      return jsonResponse({ zones: await listOrdersDeliveryZones(env.DB, tenant.id) });
    }
    if (method === 'POST') {
      ensureManager(canManageWorkspace);
      const body = await readJsonBody(request, deliveryZoneBody, BODY_LIMIT);
      return jsonResponse({ zone: await saveOrdersDeliveryZone(env.DB, tenant.id, body) }, 201);
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  const zoneMatch = path.match(/^\/api\/orders\/zones\/([a-zA-Z0-9_-]{1,80})$/);
  if (zoneMatch) {
    ensureManager(canManageWorkspace);
    const zoneId = zoneMatch[1]!;
    if (method === 'PATCH') {
      const body = await readJsonBody(request, deliveryZoneBody, BODY_LIMIT);
      return jsonResponse({ zone: await saveOrdersDeliveryZone(env.DB, tenant.id, body, zoneId) });
    }
    if (method === 'DELETE') {
      return jsonResponse(await removeOrdersDeliveryZone(env.DB, tenant.id, zoneId));
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  if (path === '/api/orders/options') {
    if (method === 'GET') {
      const itemId = url.searchParams.get('catalog_item_id')?.trim() || undefined;
      return jsonResponse({ groups: await listMenuOptionGroups(env.DB, tenant.id, itemId) });
    }
    if (method === 'POST') {
      ensureManager(canManageWorkspace);
      const body = await readJsonBody(request, optionGroupBody, BODY_LIMIT);
      return jsonResponse({ group: await saveMenuOptionGroup(env.DB, tenant.id, body) }, 201);
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  const optMatch = path.match(/^\/api\/orders\/options\/([a-zA-Z0-9_-]{1,80})$/);
  if (optMatch) {
    ensureManager(canManageWorkspace);
    const groupId = optMatch[1]!;
    if (method === 'PATCH') {
      const body = await readJsonBody(request, optionGroupBody, BODY_LIMIT);
      return jsonResponse({ group: await saveMenuOptionGroup(env.DB, tenant.id, body, groupId) });
    }
    if (method === 'DELETE') {
      return jsonResponse(await removeMenuOptionGroup(env.DB, tenant.id, groupId));
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  const statusMatch = path.match(/^\/api\/orders\/([a-zA-Z0-9_-]{1,80})\/status$/);
  if (statusMatch) {
    if (method !== 'PATCH') return jsonResponse({ error: 'Método não permitido.' }, 405);
    const body = await readJsonBody(request, orderStatusBody, BODY_LIMIT);
    const order = await advanceOrderStatus(
      env.DB,
      tenant.id,
      statusMatch[1]!,
      body.status,
      user.id,
    );
    return jsonResponse({ order });
  }

  if (path === '/api/orders') {
    if (method === 'GET') {
      const rawStatus = url.searchParams.get('status')?.trim();
      const status =
        rawStatus && (ORDER_STATUSES as readonly string[]).includes(rawStatus)
          ? (rawStatus as OrderStatus)
          : undefined;
      return jsonResponse(await listWorkspaceOrders(env.DB, tenant.id, status));
    }
    if (method === 'POST') {
      const body = await readJsonBody(request, manualOrderBody, BODY_LIMIT);
      return jsonResponse({ order: await createManualOrder(env.DB, tenant.id, body) }, 201);
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  return jsonResponse({ error: 'Rota não encontrada.' }, 404);
}
