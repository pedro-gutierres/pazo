import type { RequestPortalContext } from '../account';
import {
  buildCatalogDetailStatements,
  catalogReferencingSql,
} from '../app/attendance/catalog-details';
import { reviewCatalogChange } from '../app/attendance/catalog-impact';
import {
  catalogRoutes,
  deleteCatalogItem,
  listCatalog,
  saveCatalogItem,
  type CatalogItemInput,
} from '../catalog';
import type { Env } from '../shared/types';
import { requireWorkspaceManager, type WorkspaceRouteContext } from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

export async function handleCatalogRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  const unmatched = unmatchedRoute(catalogRoutes, request, url);
  if (unmatched) return unmatched;
  const auth = await requireWorkspaceManager(request, env, portal);
  const { tenant } = auth;

  if (matchRoute(catalogRoutes.list, request, url))
    return routeResponse(catalogRoutes.list, await listCatalog(env.DB, tenant));
  if (matchRoute(catalogRoutes.create, request, url)) {
    const input = await readRouteBody(catalogRoutes.create, request);
    const saved = await saveItem(env, auth, input);
    return routeResponse(catalogRoutes.create, saved.catalog, saved.created ? 201 : 200);
  }
  const updated = matchRoute(catalogRoutes.update, request, url);
  if (updated) {
    const input = await readRouteBody(catalogRoutes.update, request);
    const saved = await saveItem(env, auth, input, updated.id);
    return routeResponse(catalogRoutes.update, saved.catalog, saved.created ? 201 : 200);
  }
  const removed = matchRoute(catalogRoutes.remove, request, url);
  if (!removed) return null;
  const { revision } = await readRouteBody(catalogRoutes.remove, request);
  return routeResponse(
    catalogRoutes.remove,
    await deleteCatalogItem({
      db: env.DB,
      tenant,
      itemId: removed.id,
      revision,
      referencingSql: catalogReferencingSql(),
    }),
  );
}

async function saveItem(
  env: Env,
  { tenant, user }: WorkspaceRouteContext,
  input: CatalogItemInput,
  itemId?: string,
) {
  const { directory, item, revision, created } = await saveCatalogItem({
    db: env.DB,
    tenant,
    itemId,
    input,
    reviewChange: (before, after) =>
      reviewCatalogChange(env.DB, tenant, user.id, before, after, input.impactId),
    isUpdate: Boolean(itemId),
    buildDetailStatements: (savedItem, rev) =>
      buildCatalogDetailStatements(env.DB, tenant.id, savedItem, rev),
    referencingSql: catalogReferencingSql(),
  });
  return { catalog: { ...directory, item, revision }, created };
}
