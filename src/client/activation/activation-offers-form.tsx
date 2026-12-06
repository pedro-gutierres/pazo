import { useRef } from 'preact/hooks';
import type { CatalogEntry } from '../../catalog/catalog-contract';
import type { AttendanceSelection } from '../../attendance/attendance-selection-contract';
import { pz } from '../../shared/pz-classes';

export type ActivationOffersView = {
  selection: AttendanceSelection;
  offers: CatalogEntry[];
  error: string;
  saving: boolean;
  dirty: boolean;
};

export function ActivationOffersForm({
  view,
  active,
  onChange,
  onSave,
}: {
  view: ActivationOffersView;
  active?: boolean;
  onChange: (selection: AttendanceSelection) => void;
  onSave: () => void;
}) {
  const { selection, offers, error, saving, dirty } = view;
  const agenda = selection.vertical === 'agenda';
  const savedGuidance = useRef(new Map<string, string>());
  if (!agenda) {
    for (const product of selection.products) {
      if (product.guidance) savedGuidance.current.set(product.id, product.guidance);
    }
  }
  const ids = agenda ? selection.service_ids : selection.products.map((item) => item.id);
  const indexed = new Map(offers.map((offer) => [offer.id, offer]));
  const ordered = [
    ...ids.map((id) => ({ id, name: indexed.get(id)?.name ?? 'Item indisponível' })),
    ...offers.filter((offer) => !ids.includes(offer.id)),
  ];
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
        {!ordered.length && <p class={pz.hint}>Adicione itens ao catálogo para escolher aqui.</p>}
        {ordered.map(({ id, name }) => (
          <label key={id} class="flex items-center gap-2 text-sm">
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
            {name}
          </label>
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
