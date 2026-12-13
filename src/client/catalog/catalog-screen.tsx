import { useRef } from 'preact/hooks';
import { formatCatalogPrice } from '../../catalog/catalog-contract';
import { pz } from '../../shared/pz-classes';
import { Button, cx } from '../components';
import { AlertIcon, BanIcon, CheckCircleIcon, TrashIcon } from '../components/icons';
import { CatalogEditor } from './catalog-editor-section';
import {
  type CatalogEditorState,
  type CatalogRow,
  type CatalogScreenActions,
  type CatalogScreenRefs,
  type CatalogScreenState,
  type CatalogUsage,
  type OfferForm,
  orderItemHelp,
  productHelp,
  serviceHelp,
} from './catalog-types';

export { orderItemHelp, productHelp, serviceHelp };
export type {
  CatalogEditorState,
  CatalogRow,
  CatalogScreenActions,
  CatalogScreenRefs,
  CatalogScreenState,
  CatalogUsage,
  OfferForm,
};

const formCopy: Record<OfferForm, { description: string; columns: [string, string] }> = {
  service: {
    description: 'O que a IA pode agendar, com duração, preço e quem atende.',
    columns: ['Duração', 'Preço'],
  },
  product: {
    description: 'O que o negócio vende ou entrega de graça, por link ou com instruções.',
    columns: ['Preço', 'Tipo'],
  },
  order_item: {
    description: 'O que o cliente pode pedir, com preço e opções.',
    columns: ['Preço', 'Seção'],
  },
  quote_service: {
    description: 'O que você orça, com as perguntas que a IA faz antes de te passar o caso.',
    columns: ['Preço', 'Perguntas'],
  },
};

function description(state: CatalogScreenState) {
  return state.form === 'product' && state.requiresCheckoutLink
    ? 'O que você vende, cada um com o link de compra.'
    : formCopy[state.form].description;
}

function UsageStatus({ usage }: { usage: CatalogUsage }) {
  if (usage === 'pending')
    return (
      <span
        data-catalog-usage="pending"
        class="inline-flex items-center gap-1.5 text-[13px] font-medium text-pz-attention"
      >
        <AlertIcon size={16} class="shrink-0 text-pz-attention-mark" />
        <span>Informações incompletas</span>
      </span>
    );
  const ready = usage === 'ready';
  const label = ready ? 'Pronto para o atendimento' : 'Fora do atendimento';
  return (
    <span
      data-catalog-usage={usage}
      role="img"
      aria-label={label}
      title={label}
      class={cx('inline-flex', ready ? 'text-pz-success' : 'text-pz-muted')}
    >
      {ready ? <CheckCircleIcon size={18} /> : <BanIcon size={18} />}
    </span>
  );
}

function Directory({
  state,
  actions,
  refs,
}: {
  state: CatalogScreenState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  const copy = formCopy[state.form];
  const label = state.vocabulary.singular;
  const heading = state.vocabulary.label;
  const photoInput = useRef<HTMLInputElement>(null);
  const photo = state.photoImport;
  const selectedDrafts = photo?.drafts.filter((draft) => draft.selected).length ?? 0;

  return (
    <section
      id="catalogDirectory"
      aria-labelledby="catalogHeading"
      hidden={Boolean(state.editor)}
      class="flex flex-col gap-5"
    >
      <input
        ref={photoInput}
        id="catalogImportPhotoInput"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file && actions.onImportPhoto) actions.onImportPhoto(file);
        }}
      />
      <header class="flex flex-wrap items-end justify-between gap-4">
        <div class="flex max-w-2xl flex-col gap-1.5">
          <h2
            id="catalogHeading"
            class="m-0 text-[28px] font-semibold leading-tight tracking-tight text-pz-ink"
          >
            {heading}
          </h2>
          <p class="m-0 text-base leading-normal text-pz-muted">{description(state)}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {actions.onImportPhoto && state.rows.length > 0 && (
            <Button
              id="catalogPhotoHeaderBtn"
              disabled={photo?.loading || photo?.saving}
              onClick={() => photoInput.current?.click()}
            >
              {photo?.loading ? 'Lendo foto…' : 'Foto do catálogo'}
            </Button>
          )}
          <Button
            id={state.form === 'service' ? 'createService' : 'createProduct'}
            variant="primary"
            buttonRef={(el) => {
              if (refs) refs.create = el;
            }}
            onClick={actions.onCreate}
          >
            {`Cadastrar ${label}`}
          </Button>
        </div>
      </header>
      <p id="catalogStatus" role="status" hidden={!state.status} class="m-0 text-sm text-pz-muted">
        {state.status}
      </p>
      {photo?.error && (
        <p id="catalogPhotoError" role="alert" class="m-0 text-sm text-pz-danger">
          {photo.error}
        </p>
      )}
      {photo && photo.drafts.length > 0 && (
        <section
          id="catalogPhotoReview"
          aria-labelledby="catalogPhotoReviewHeading"
          class={`${pz.panel} flex flex-col gap-4 p-5`}
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 id="catalogPhotoReviewHeading" class="m-0 text-base font-semibold text-pz-ink">
              Confira o que encontrei na foto ({selectedDrafts} de {photo.drafts.length})
            </h3>
            <div class="flex items-center gap-2">
              <Button
                id="catalogCancelPhotoImport"
                disabled={photo.saving}
                onClick={actions.onCancelPhotoImport}
              >
                Cancelar
              </Button>
              <Button
                id="catalogConfirmPhotoImport"
                variant="primary"
                disabled={!selectedDrafts || photo.saving}
                onClick={actions.onConfirmPhotoImport}
              >
                {photo.saving ? 'Adicionando…' : 'Adicionar selecionados'}
              </Button>
            </div>
          </div>
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            {photo.drafts.map((draft, index) => (
              <li
                key={`${draft.name}-${index}`}
                class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pz-line px-3.5 py-2.5 text-sm"
              >
                <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    class={pz.checkbox}
                    checked={draft.selected}
                    disabled={photo.saving}
                    onChange={(event) =>
                      actions.onTogglePhotoDraft?.(index, event.currentTarget.checked)
                    }
                  />
                  <span class="min-w-0 truncate font-medium text-pz-ink">{draft.name}</span>
                  {draft.category && (
                    <span class="rounded bg-pz-soft px-2 py-0.5 text-xs text-pz-muted">
                      {draft.category}
                    </span>
                  )}
                </label>
                <span class="shrink-0 tabular-nums text-pz-muted">
                  {draft.duration_minutes ? `${draft.duration_minutes} min · ` : ''}
                  {draft.price_cents !== null
                    ? formatCatalogPrice({ price_cents: draft.price_cents })
                    : 'Sem preço'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!state.rows.length && !photo?.drafts.length && !state.status.startsWith('Carregando') && (
        <section id="catalogEmptyState" class={`${pz.panel} flex flex-col items-start gap-4 p-6`}>
          <div class="flex flex-col gap-1">
            <h3 class="m-0 text-base font-semibold text-pz-ink">Como prefere começar?</h3>
            <p class="m-0 text-sm text-pz-muted">
              Mande uma foto da sua tabela de preços que eu monto a lista, ou cadastre um por vez.
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            {actions.onImportPhoto && (
              <Button
                id="catalogImportPhotoBtn"
                variant="primary"
                disabled={photo?.loading}
                onClick={() => photoInput.current?.click()}
              >
                {photo?.loading ? 'Lendo foto…' : 'Foto do catálogo'}
              </Button>
            )}
            <Button id="catalogCreateManual" onClick={actions.onCreate}>
              Adicionar manualmente
            </Button>
          </div>
        </section>
      )}
      <div
        class="overflow-x-auto rounded-xl border border-pz-line bg-pz-panel"
        hidden={!state.rows.length}
      >
        <table
          id="catalogTable"
          aria-labelledby="catalogHeading"
          class="w-full min-w-[34rem] border-collapse text-left text-sm"
        >
          <thead>
            <tr class="border-b border-pz-line text-[13px] text-pz-muted">
              <th scope="col" class="w-[36%] px-5 py-3 font-medium">
                Nome
              </th>
              <th id="catalogDetailsHeading" scope="col" class="px-3 py-3 font-medium">
                {copy.columns[0]}
              </th>
              <th id="catalogSecondDetailHeading" scope="col" class="px-3 py-3 font-medium">
                {copy.columns[1]}
              </th>
              <th scope="col" class="px-5 py-3 text-right font-medium">
                No atendimento
              </th>
            </tr>
          </thead>
          <tbody id="catalogRows">
            {state.rows.map((row) => (
              <tr key={row.id} class="border-b border-pz-line last:border-b-0">
                <th scope="row" class="px-5 py-3.5 font-normal">
                  <div class="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-catalog-id={row.id}
                      ref={(el) => {
                        if (!refs) return;
                        if (el) refs.rowButtons.set(row.id, el);
                        else if (refs.rowButtons.get(row.id)?.isConnected === false)
                          refs.rowButtons.delete(row.id);
                      }}
                      onClick={() => actions.onOpen(row.id)}
                      class="text-left font-semibold text-pz-ink underline decoration-transparent underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
                    >
                      {row.name}
                    </button>
                    {row.category && (
                      <span class="rounded bg-pz-soft px-2 py-0.5 text-xs text-pz-muted">
                        {row.category}
                      </span>
                    )}
                  </div>
                </th>
                {row.details.map((detail, index) => (
                  <td key={index} class="px-3 py-3.5 tabular-nums text-pz-ink">
                    {detail}
                  </td>
                ))}
                <td class="px-5 py-3.5">
                  <div class="flex items-center justify-end gap-3">
                    <UsageStatus usage={row.usage} />
                    <button
                      type="button"
                      data-catalog-delete={row.id}
                      aria-label={`Excluir ${row.name}`}
                      title={`Excluir ${label}`}
                      disabled={state.removing === row.id}
                      onClick={(event) => actions.onDelete(row.id, event.currentTarget)}
                      class="flex h-8 w-8 items-center justify-center rounded-lg text-pz-muted hover:bg-pz-danger-soft hover:text-pz-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent disabled:opacity-40"
                    >
                      <TrashIcon size={17} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {state.suggestions && state.suggestions.length > 0 && actions.onAdoptSuggestion && (
        <section
          id="catalogSuggestions"
          aria-labelledby="catalogSuggestionsHeading"
          class={`${pz.panel} flex flex-col gap-3 p-5`}
        >
          <div class="flex flex-col gap-0.5">
            <h3 id="catalogSuggestionsHeading" class="m-0 text-base font-semibold text-pz-ink">
              Sugestões para começar rápido
            </h3>
            <p class="m-0 text-[13px] text-pz-muted">
              São só sugestões: nada entra na sua lista até você confirmar e informar o preço.
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            {state.suggestions.map((offer) => (
              <Button
                key={offer.key}
                variant="secondary"
                data-catalog-suggestion={offer.key}
                onClick={() => actions.onAdoptSuggestion?.(offer)}
              >
                {offer.name}
                {offer.duration ? ` · ${offer.duration}` : ''}
              </Button>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}

/** Uma página de oferta (Serviços, Produtos ou Cardápio): a lista e o cadastro de cada item. */
export function CatalogScreen({
  state,
  actions,
  refs,
}: {
  state: CatalogScreenState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  return (
    <div class="flex flex-col gap-5">
      <Button
        id="catalogReturn"
        variant="ghost"
        class="-ml-2 self-start"
        hidden={!state.returnVisible}
        onClick={actions.onReturn}
      >
        Voltar ao atendimento
      </Button>
      <Directory state={state} actions={actions} refs={refs} />
      <CatalogEditor editor={state.editor} actions={actions} refs={refs} />
      {state.growProducts && actions.onGrowProducts && (
        <p class="m-0 text-[13px] text-pz-muted" data-catalog-grow>
          Também vende produtos?{' '}
          <button
            type="button"
            id="btnCatalogGrowProducts"
            class="border-0 bg-transparent p-0 text-[13px] text-pz-ink underline"
            onClick={actions.onGrowProducts}
          >
            Vender por aqui também
          </button>
        </p>
      )}
    </div>
  );
}
