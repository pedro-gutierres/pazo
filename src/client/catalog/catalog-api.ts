import { apiJson } from '../core/fetch';
import type { CatalogItemInput, CatalogResponse } from '../../catalog/catalog-contract';

export type CatalogData = CatalogResponse;

function request(workspace: string, path: string, init?: RequestInit): Promise<CatalogResponse> {
  return apiJson<CatalogResponse>(
    '/api/catalog' + path,
    {
      ...init,
      headers: { 'content-type': 'application/json', 'X-Workspace-Slug': workspace },
    },
    'Não foi possível acessar o catálogo.',
  );
}

export const catalogApi = {
  list: (workspace: string) => request(workspace, ''),
  save: (workspace: string, id: string | undefined, data: CatalogItemInput) =>
    request(workspace, id ? '/' + encodeURIComponent(id) : '', {
      method: id ? 'PATCH' : 'POST',
      body: JSON.stringify(data),
    }),
  remove: (workspace: string, id: string, revision: string) =>
    request(workspace, '/' + encodeURIComponent(id), {
      method: 'DELETE',
      body: JSON.stringify({ revision }),
    }),
};
