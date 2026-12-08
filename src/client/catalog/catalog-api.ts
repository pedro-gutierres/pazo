import { apiFetch, apiJson } from '../core/fetch';
import type { CatalogItemInput, CatalogResponse } from '../../catalog/catalog-contract';
import type { OfferPage } from '../../shared/business-presets';

export type CatalogData = CatalogResponse;

import type { ImportedOptionGroup } from './catalog-types';

export interface ImportedCatalogDraft {
  name: string;
  description: string;
  category: string;
  price_cents: number | null;
  duration_minutes: number | null;
  option_groups?: ImportedOptionGroup[];
}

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
  importPhoto: async (
    workspace: string,
    page: OfferPage,
    file: File,
  ): Promise<{ items: ImportedCatalogDraft[] }> => {
    const body = new FormData();
    body.set('photo', file);
    body.set('page', page);
    const response = await apiFetch('/api/catalog/import-photo', {
      method: 'POST',
      headers: { 'X-Workspace-Slug': workspace },
      body,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'Não consegui ler esta foto agora. Tente novamente.');
    }
    return data as { items: ImportedCatalogDraft[] };
  },
};
