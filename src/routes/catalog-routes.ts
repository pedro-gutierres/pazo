import type { RequestPortalContext } from '../account';
import {
  buildCatalogDetailStatements,
  catalogReferencingSql,
} from '../app/attendance/catalog-details';
import { reviewCatalogChange } from '../app/attendance/catalog-impact';
import {
  CATALOG_PHOTO_MAX_BYTES,
  catalogRoutes,
  deleteCatalogItem,
  extractCatalogFromPhoto,
  listCatalog,
  saveCatalogItem,
  type CatalogItemInput,
} from '../catalog';
import { isOfferPage, presetOfferPage } from '../shared/business-presets';
import { AppError } from '../shared/errors';
import { parseMultipartBytes, readBounded } from '../shared/http';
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
  if (matchRoute(catalogRoutes.importPhoto, request, url))
    return importCatalogPhoto(request, env, tenant);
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

async function importCatalogPhoto(
  request: Request,
  env: Env,
  tenant: WorkspaceRouteContext['tenant'],
) {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    throw new AppError(400, undefined, 'Envie a foto do catálogo como arquivo.');
  }
  let raw: ArrayBuffer;
  try {
    raw = await readBounded(request.body, CATALOG_PHOTO_MAX_BYTES + 64 * 1024);
  } catch {
    throw new AppError(413, undefined, 'A foto precisa ter até 5 MB.');
  }
  const form = await parseMultipartBytes(raw, contentType);
  const file = form.get('photo');
  if (!(file instanceof File)) {
    throw new AppError(400, undefined, 'Escolha uma foto do catálogo para enviar.');
  }
  const requested = form.get('page');
  const page = isOfferPage(requested) ? presetOfferPage(tenant.preset_id, requested) : undefined;
  if (!page) throw new AppError(400, undefined, 'Abra a página onde os itens vão entrar.');
  const result = await extractCatalogFromPhoto({
    env,
    bytes: new Uint8Array(await file.arrayBuffer()),
    mimeType: file.type,
    page,
  });
  return routeResponse(catalogRoutes.importPhoto, result);
}
