import { apiFetch } from './core/fetch';
import type { CatalogDirectory, CatalogEntry } from '../catalog/catalog';
import type { CatalogItemInput } from '../catalog/catalog-contract';

export type CatalogData = CatalogDirectory & { revision: string; item?: CatalogEntry };

async function request(workspace: string, path: string, init?: RequestInit): Promise<CatalogData> {
  const response = await apiFetch('/api/catalog' + path, {
    ...init,
    headers: { 'content-type': 'application/json', 'X-Workspace-Slug': workspace },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Não foi possível acessar o catálogo.');
  return data;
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
