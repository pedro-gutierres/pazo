import {
  defaultProductKind,
  defaultServiceModality,
} from '../../account/business-profile-contract';
import { showToast } from '../core/feedback';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { ruleWorkspace } from '../rules/rules-api';
import { catalogApi, type CatalogData } from './catalog-api';
import type { CatalogScreenState, CatalogSection } from './catalog-types';

export interface CatalogPhotoFlowContext {
  getKind: () => CatalogSection;
  getScope: () => string;
  getData: () => CatalogData | undefined;
  isWriting: () => boolean;
  view: CatalogScreenState;
  storeCatalog: (result: CatalogData) => void;
  renderDirectory: () => void;
  draw: () => void;
}

export async function runCatalogPhotoImport(ctx: CatalogPhotoFlowContext, file: File) {
  if (!ctx.getData() || ctx.isWriting()) return;
  const activeScope = ctx.getScope();
  ctx.view.photoImport = { loading: true, saving: false, error: '', drafts: [] };
  ctx.draw();
  try {
    const result = await catalogApi.importPhoto(activeScope, file);
    if (activeScope !== ruleWorkspace()) return;
    ctx.view.photoImport = {
      loading: false,
      saving: false,
      error: '',
      drafts: result.items.map((item) => ({ ...item, selected: true })),
    };
    ctx.draw();
  } catch (error) {
    if (activeScope !== ruleWorkspace()) return;
    ctx.view.photoImport = {
      loading: false,
      saving: false,
      error: error instanceof Error ? error.message : 'Não consegui ler esta foto agora.',
      drafts: [],
    };
    ctx.draw();
  }
}

export async function runConfirmCatalogPhotoImport(ctx: CatalogPhotoFlowContext) {
  const photo = ctx.view.photoImport;
  const currentData = ctx.getData();
  if (!photo || photo.saving || !currentData) return;
  const chosen = photo.drafts.filter((draft) => draft.selected);
  if (!chosen.length) return;
  const activeScope = ctx.getScope();
  photo.saving = true;
  photo.error = '';
  ctx.draw();
  let added = 0;
  try {
    for (const draft of chosen) {
      const latest = ctx.getData();
      if (activeScope !== ruleWorkspace() || !latest) return;
      const isSrv = ctx.getKind() === 'service';
      const payload = isSrv
        ? {
            kind: 'service' as const,
            name: draft.name,
            description: draft.description,
            category: draft.category || undefined,
            duration: draft.duration_minutes ? `${draft.duration_minutes} minutos` : '30 minutos',
            pricing: (draft.price_cents === 0 ? 'free' : 'paid') as 'free' | 'paid',
            price:
              draft.price_cents && draft.price_cents > 0
                ? (draft.price_cents / 100).toFixed(2).replace('.', ',')
                : '',
            modality: defaultServiceModality({ offerings: latest.offerings }),
            revision: latest.revision,
          }
        : {
            kind: defaultProductKind({ offerings: latest.offerings }),
            name: draft.name,
            description: draft.description,
            category: draft.category || undefined,
            pricing: (draft.price_cents === 0 ? 'free' : 'paid') as 'free' | 'paid',
            price:
              draft.price_cents && draft.price_cents > 0
                ? (draft.price_cents / 100).toFixed(2).replace('.', ',')
                : '',
            revision: latest.revision,
          };
      const updated = await catalogApi.save(activeScope, undefined, payload);
      ctx.storeCatalog(updated);
      added++;
    }
    ctx.view.photoImport = undefined;
    ctx.renderDirectory();
    await loadOnboarding();
    showToast(
      added === 1 ? '1 item adicionado ao catálogo!' : `${added} itens adicionados ao catálogo!`,
      'emerald',
    );
  } catch (error) {
    photo.saving = false;
    photo.error =
      error instanceof Error ? error.message : 'Não consegui adicionar todos os itens da foto.';
    ctx.draw();
  }
}
