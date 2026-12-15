import { reviewCatalogChange } from '../app/attendance/catalog-impact';
import type { RequestPortalContext } from '../account';
import {
  buildCatalogDetailStatements,
  catalogReferencingSql,
} from '../app/attendance/catalog-details';
import { requireSession } from '../app/workspace/workspace-session';
import {
  CATALOG_PHOTO_MAX_BYTES,
  catalogDeleteBody,
  catalogItemBody,
  deleteCatalogItem,
  extractCatalogFromPhoto,
  listCatalog,
  saveCatalogItem,
  type CatalogResponse,
} from '../catalog';
import { isOfferPage, presetOfferPage } from '../shared/business-presets';
import { AppError } from '../shared/errors';
import { jsonResponse, parseMultipartBytes, readBounded, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const catalogBodyLimit = 32 * 1024;

export async function handleCatalogRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  if (url.pathname === '/api/catalog/import-photo') {
    if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
    const auth = await requireSession(request, env, portal);
    if (!auth.canManageWorkspace)
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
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
    const page = isOfferPage(requested)
      ? presetOfferPage(auth.tenant.preset_id, requested)
      : undefined;
    if (!page) throw new AppError(400, undefined, 'Abra a página onde os itens vão entrar.');
    const result = await extractCatalogFromPhoto({
      env,
      bytes: new Uint8Array(await file.arrayBuffer()),
      mimeType: file.type,
      page,
    });
    return jsonResponse(result);
  }

  const match = url.pathname.match(/^\/api\/catalog(?:\/([A-Za-z0-9_-]{1,80}))?$/);
  if (!match) return null;
  const auth = await requireSession(request, env, portal);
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
    reviewChange: (before, after) =>
      reviewCatalogChange(env.DB, auth.tenant, auth.user.id, before, after, body.impactId),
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
