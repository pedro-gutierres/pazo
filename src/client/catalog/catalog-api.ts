import { type CatalogItemInput, catalogRoutes } from '../../catalog/catalog-contract';
import { callApi } from '../core/api-client';

const fallbackError = 'Não foi possível acessar o catálogo.';

export const catalogApi = {
  list: (workspaceSlug: string) => callApi(catalogRoutes.list, { workspaceSlug, fallbackError }),
  save: (workspaceSlug: string, id: string | undefined, body: CatalogItemInput) =>
    id
      ? callApi(catalogRoutes.update, { params: { id }, body, workspaceSlug, fallbackError })
      : callApi(catalogRoutes.create, { body, workspaceSlug, fallbackError }),
  remove: (workspaceSlug: string, id: string, revision: string) =>
    callApi(catalogRoutes.remove, {
      params: { id },
      body: { revision },
      workspaceSlug,
      fallbackError,
    }),
};
