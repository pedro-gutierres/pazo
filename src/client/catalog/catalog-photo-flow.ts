import type { OfferPage } from '../../shared/business-presets';
import {
  defaultProductKind,
  defaultServiceModality,
} from '../../account/business-profile-contract';
import { defaultQuoteQuestions } from '../../shared/quotes-contract';
import { showToast } from '../core/feedback';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { ruleWorkspace } from '../rules/rules-api';
import { ordersApi } from '../verticals/orders/orders-api';
import type { CatalogResponse } from '../../catalog/catalog-contract';
import { catalogApi } from './catalog-api';
import type { CatalogScreenState, OfferForm } from './catalog-types';

export interface CatalogPhotoFlowContext {
  getPage: () => OfferPage;
  getForm: () => OfferForm;
  /** Vocabulário do negócio, para as perguntas padrão do serviço sob orçamento. */
  getNiche: () => string | null | undefined;
  getScope: () => string;
  getData: () => CatalogResponse | undefined;
  isWriting: () => boolean;
  view: CatalogScreenState;
  storeCatalog: (result: CatalogResponse) => void;
  renderDirectory: () => void;
  draw: () => void;
}

export async function runCatalogPhotoImport(ctx: CatalogPhotoFlowContext, file: File) {
  if (!ctx.getData() || ctx.isWriting()) return;
  const activeScope = ctx.getScope();
  ctx.view.photoImport = { loading: true, saving: false, error: '', drafts: [] };
  ctx.draw();
  try {
    const result = await catalogApi.importPhoto(activeScope, ctx.getPage(), file);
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
      const form = ctx.getForm();
      const isOrders = form === 'order_item';
      const price =
        draft.price_cents && draft.price_cents > 0
          ? (draft.price_cents / 100).toFixed(2).replace('.', ',')
          : '';
      const common = {
        page: ctx.getPage(),
        name: draft.name,
        note: draft.description,
        category: draft.category || undefined,
        revision: latest.revision,
      };
      const payload =
        form === 'quote_service'
          ? {
              ...common,
              kind: 'service' as const,
              // Preço lido na foto vira valor inicial; sem preço, fica sob orçamento.
              ...(price
                ? { price_type: 'from' as const, price }
                : { price_type: 'quote' as const }),
              questions: [...defaultQuoteQuestions(ctx.getNiche())],
            }
          : form === 'service'
            ? {
                ...common,
                kind: 'service' as const,
                duration: draft.duration_minutes ? String(draft.duration_minutes) : '30',
                pricing: (draft.price_cents === 0 ? 'free' : 'paid') as 'free' | 'paid',
                price,
                modality: defaultServiceModality({ offerings: latest.offerings }),
              }
            : isOrders
              ? {
                  ...common,
                  price,
                  ...(!draft.price_cents && draft.option_groups?.length
                    ? { price_type: 'by_option' as const }
                    : {}),
                  confirm_incomplete: true,
                }
              : {
                  ...common,
                  kind: defaultProductKind({ offerings: latest.offerings }),
                  pricing: (draft.price_cents === 0 ? 'free' : 'paid') as 'free' | 'paid',
                  price,
                  confirm_incomplete: true,
                };
      const updated = await catalogApi.save(activeScope, undefined, payload);
      ctx.storeCatalog(updated);
      if (isOrders && updated.item?.id && draft.option_groups?.length) {
        for (const group of draft.option_groups) {
          await ordersApi.createOptionGroup({
            catalog_item_id: updated.item.id,
            name: group.name,
            min_select: group.min_select,
            max_select: group.max_select,
            allow_half_and_half: group.allow_half_and_half,
            pricing_rule: group.pricing_rule,
            options: group.options.map((opt) => ({
              name: opt.name,
              price_cents: opt.price_cents,
              available: true,
            })),
          });
        }
      }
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
