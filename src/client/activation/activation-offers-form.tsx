import type { CatalogEntry } from '../../catalog/catalog-contract';
import type {
  AttendanceSelection,
  AttendanceSelectionResponse,
} from '../../app/attendance-selection-contract';
import { channelNames } from '../../shared/dashboard-navigation';
import type { SupportedChannel } from '../../shared/types';
import { pz } from '../../shared/pz-classes';

export type ActivationOffersView = {
  selection: AttendanceSelection;
  sources?: AttendanceSelectionResponse['sources'];
  sourceChannel?: SupportedChannel;
  selectionCustom?: boolean;
  offers: CatalogEntry[];
  error: string;
  saving: boolean;
  dirty: boolean;
};

export function ActivationOffersForm({
  view,
  active,
  onChange,
  onChooseSource,
  onSave,
}: {
  view: ActivationOffersView;
  active?: boolean;
  onChange: (selection: AttendanceSelection) => void;
  onChooseSource?: (channel: SupportedChannel) => void;
  onSave: () => void;
}) {
  const { selection, offers, error, saving, dirty } = view;
  const agenda = selection.vertical === 'agenda';
  const sourceMissing = Boolean(view.sources?.length && !view.sourceChannel);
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
        if (dirty && ids.length && !saving && !sourceMissing) onSave();
      }}
    >
      {view.sources && view.sources.length > 1 && (
        <div class={pz.field}>
          <label for="attendancePreferenceSource">
            De qual canal quer aproveitar as preferências?
          </label>
          <select
            id="attendancePreferenceSource"
            value={view.sourceChannel ?? ''}
            disabled={saving}
            onChange={(event) => {
              const channel = event.currentTarget.value;
              if (channel === 'whatsapp' || channel === 'instagram') onChooseSource?.(channel);
            }}
          >
            <option value="" disabled>
              Escolha um canal
            </option>
            {view.sources.map((source) => (
              <option key={source.channel} value={source.channel}>
                {channelNames[source.channel]} · {source.name}
              </option>
            ))}
          </select>
        </div>
      )}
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
                else
                  onChange({
                    ...selection,
                    products: checked
                      ? [...selection.products, { id }]
                      : selection.products.filter((item) => item.id !== id),
                  });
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
        disabled={!dirty || !ids.length || saving || sourceMissing}
      >
        Salvar ofertas
      </button>
    </form>
  );
}
