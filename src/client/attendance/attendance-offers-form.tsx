import { useRef } from 'preact/hooks';
import type { CatalogEntry } from '../../catalog/catalog-contract';
import type { AttendanceSelection } from '../../attendance/profiles/attendance-selection-contract';
import { pz } from '../../shared/pz-classes';

export type AttendanceOffersView = {
  selection: AttendanceSelection;
  offers: CatalogEntry[];
  /** Itens ativos mas ainda incompletos: nunca sugerir adicionar quando basta completar. */
  incompleteOffers?: CatalogEntry[];
  /** Itens desativados na página principal. */
  disabledOffersCount?: number;
  /** Todos os itens da vertical para exibir nome e motivo real se um selecionado ficou inválido. */
  allOffers?: CatalogEntry[];
  error: string;
  saving: boolean;
  dirty: boolean;
};

export function AttendanceOffersForm({
  view,
  active,
  onChange,
  onSave,
  onOpenOffer,
}: {
  view: AttendanceOffersView;
  active?: boolean;
  onChange: (selection: AttendanceSelection) => void;
  onSave: () => void;
  onOpenOffer?: (itemId?: string) => void;
}) {
  const {
    selection,
    offers,
    incompleteOffers = [],
    disabledOffersCount = 0,
    allOffers = [],
    error,
    saving,
    dirty,
  } = view;
  const agenda = selection.vertical === 'agenda';
  const savedGuidance = useRef(new Map<string, string>());
  if (!agenda) {
    for (const product of selection.products) {
      if (product.guidance) savedGuidance.current.set(product.id, product.guidance);
    }
  }
  const ids = agenda ? selection.service_ids : selection.products.map((item) => item.id);
  const indexed = new Map(offers.map((offer) => [offer.id, offer]));
  const allIndexed = new Map(allOffers.map((offer) => [offer.id, offer]));
  const ordered = [
    ...ids.map((id) => {
      const eligible = indexed.get(id);
      if (eligible) return { id, name: eligible.name, invalid: false, pending: [] as string[] };
      const raw = allIndexed.get(id);
      return {
        id,
        name: raw?.name ?? 'Item indisponível',
        invalid: true,
        pending: raw ? (raw.checked === false ? ['Desativado'] : raw.pending) : ['Removido'],
      };
    }),
    ...offers
      .filter((offer) => !ids.includes(offer.id))
      .map((offer) => ({
        id: offer.id,
        name: offer.name,
        invalid: false,
        pending: [] as string[],
      })),
  ];
  const nounSingular = agenda ? 'serviço' : 'produto';
  const nounPlural = agenda ? 'serviços' : 'produtos';
  const firstIncomplete = incompleteOffers[0];
  return (
    <form
      id="attendanceOffers"
      tabIndex={-1}
      class={`${pz.panel} flex flex-col gap-4 p-5`}
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && ids.length && !saving) onSave();
      }}
    >
      <fieldset class="flex flex-col gap-2" disabled={saving}>
        <legend class="mb-2 text-base font-semibold">
          {agenda ? 'Quais serviços a IA deve oferecer?' : 'Quais produtos a IA deve oferecer?'}
        </legend>
        {!ordered.length && incompleteOffers.length > 0 && (
          <div
            data-offers-empty="incomplete"
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pz-line bg-pz-soft p-3 text-sm"
          >
            <p class="m-0 text-pz-ink">
              {incompleteOffers.length === 1
                ? `Complete o ${nounSingular} pendente para escolher aqui.`
                : `Complete um dos ${incompleteOffers.length} ${nounPlural} para escolher aqui.`}
            </p>
            {onOpenOffer && firstIncomplete && (
              <button
                type="button"
                class={pz.secondary}
                data-complete-offer={firstIncomplete.id}
                onClick={() => onOpenOffer(firstIncomplete.id)}
              >
                Completar {firstIncomplete.name}
              </button>
            )}
          </div>
        )}
        {!ordered.length && incompleteOffers.length === 0 && disabledOffersCount > 0 && (
          <div
            data-offers-empty="disabled"
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pz-line bg-pz-soft p-3 text-sm"
          >
            <p class="m-0 text-pz-ink">Ative um {nounSingular} desativado para escolher aqui.</p>
            {onOpenOffer && (
              <button type="button" class={pz.secondary} onClick={() => onOpenOffer()}>
                Abrir {agenda ? 'Serviços' : 'Produtos'}
              </button>
            )}
          </div>
        )}
        {!ordered.length && incompleteOffers.length === 0 && disabledOffersCount === 0 && (
          <div data-offers-empty="none" class="flex flex-wrap items-center justify-between gap-2">
            <p class={pz.hint}>Adicione itens ao catálogo para escolher aqui.</p>
            {onOpenOffer && (
              <button type="button" class={pz.secondary} onClick={() => onOpenOffer()}>
                Cadastrar {nounSingular}
              </button>
            )}
          </div>
        )}
        {ordered.map(({ id, name, invalid, pending }) => (
          <div key={id} class="flex flex-wrap items-center justify-between gap-2 text-sm">
            <label class="flex items-center gap-2">
              <input
                type="checkbox"
                class={pz.checkbox}
                checked={ids.includes(id)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  if (agenda)
                    onChange({
                      ...selection,
                      service_ids: checked ? [...ids, id] : ids.filter((item) => item !== id),
                    });
                  else {
                    const guidance = savedGuidance.current.get(id);
                    onChange({
                      ...selection,
                      products: checked
                        ? [...selection.products, guidance ? { id, guidance } : { id }]
                        : selection.products.filter((item) => item.id !== id),
                    });
                  }
                }}
              />
              <span>
                {name}
                {invalid && pending.length > 0 && (
                  <span class="ml-2 text-xs text-pz-danger">({pending.join(', ')})</span>
                )}
              </span>
            </label>
            {invalid && onOpenOffer && (
              <button
                type="button"
                class="text-xs font-medium text-pz-ink underline"
                data-fix-selected-offer={id}
                onClick={() => onOpenOffer(id)}
              >
                Completar
              </button>
            )}
          </div>
        ))}
        <label class="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            class={pz.checkbox}
            checked={selection.allow_catalog_actions}
            onChange={(event) =>
              onChange({ ...selection, allow_catalog_actions: event.currentTarget.checked })
            }
          />
          {agenda
            ? 'Pode agendar ou vender outros itens se o cliente pedir'
            : 'Pode vender outros produtos se o cliente pedir'}
        </label>
      </fieldset>
      {active && dirty && (
        <p class={pz.hint}>
          Ao salvar, a IA pausa nos canais ativos. Revise cada canal para voltar a atender.
        </p>
      )}
      {error && (
        <p role="alert" class="text-sm text-pz-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        class={`${pz.primary} self-end`}
        disabled={!dirty || !ids.length || saving}
      >
        Salvar ofertas
      </button>
    </form>
  );
}
