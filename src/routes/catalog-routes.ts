import type { RequestPortalContext } from '../account';
import { buildCatalogDetailStatements, catalogReferencingSql } from '../app/catalog-details';
import { requireSession } from '../app/workspace-session';
import {
  catalogDeleteBody,
  catalogItemBody,
  deleteCatalogItem,
  listCatalog,
  saveCatalogItem,
  type CatalogResponse,
} from '../catalog';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const catalogBodyLimit = 32 * 1024;

export async function handleCatalogRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  const match = url.pathname.match(/^\/api\/catalog(?:\/([A-Za-z0-9_-]{1,80}))?$/);
  if (!match) return null;
  const auth = await requireSession(request, env, portal);
  if ('response' in auth) return auth.response;
  if (!auth.canManageWorkspace)
    return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

  const itemId = match[1];
  if (!itemId && request.method === 'GET') {
    return jsonResponse((await listCatalog(env.DB, auth.tenant)) satisfies CatalogResponse);
  }

  if (itemId && request.method === 'DELETE') {
    const body = await readJsonBody(request, catalogDeleteBody, catalogBodyLimit);
    return jsonResponse(
      (await deleteCatalogItem({
        db: env.DB,
        tenant: auth.tenant,
        itemId,
        revision: body.revision,
        referencingSql: catalogReferencingSql(),
      })) satisfies CatalogResponse,
    );
  }

  if (request.method !== (itemId ? 'PATCH' : 'POST')) {
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  }

  const body = await readJsonBody(request, catalogItemBody, catalogBodyLimit);
  const { directory, item, revision, created } = await saveCatalogItem({
    db: env.DB,
    tenant: auth.tenant,
    itemId,
    input: body,
    isUpdate: Boolean(itemId),
    buildDetailStatements: (savedItem, rev) =>
      buildCatalogDetailStatements(env.DB, auth.tenant.id, savedItem, rev),
    referencingSql: catalogReferencingSql(),
  });
  return jsonResponse(
    { ...directory, item, revision } satisfies CatalogResponse,
    created ? 201 : 200,
  );
}
