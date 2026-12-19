import { useState } from 'preact/hooks';
import { formatBrlCents, type OrderDeliveryZone } from '../../shared/orders-contract';
import { pz } from '../../shared/pz-classes';
import { Button, PanelSection } from '../components';
import { Checks, Question } from './business-form-controls';

export type DeliveryDraft = {
  accepts_delivery: boolean;
  accepts_pickup: boolean;
  accepts_pay_on_delivery: boolean;
  accepts_cash_change: boolean;
  /** Como foi digitado. */
  min_order: string;
};

export type DeliveryState = {
  /** `null` quando não deu para ler o que está salvo. */
  draft: DeliveryDraft | null;
  zones: OrderDeliveryZone[];
  busy: boolean;
  error: string;
};

export type BusinessDeliveryProps = {
  state: DeliveryState;
  actions: {
    onChange: (patch: Partial<DeliveryDraft>) => void;
    onSave: () => void;
    /** Devolve se o bairro entrou, para limpar os campos. */
    onAddZone: (zone: { name: string; fee: string; minutes: number }) => Promise<boolean>;
    onRemoveZone: (id: string) => void;
  };
};

// Os campos ficam dentro do formulário das Configurações: Enter aqui resolve só esta parte.
const onEnter = (run: () => void) => (event: KeyboardEvent) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  run();
};

function Zones({ state, actions }: BusinessDeliveryProps) {
  const [name, setName] = useState('');
  const [fee, setFee] = useState('');
  const [minutes, setMinutes] = useState('40');
  const add = async () => {
    if (!name.trim() || state.busy) return;
    const added = await actions.onAddZone({
      name: name.trim(),
      fee,
      minutes: Math.min(720, Math.max(5, parseInt(minutes, 10) || 40)),
    });
    if (!added) return;
    setName('');
    setFee('');
  };
  const enter = onEnter(() => void add());
  return (
    <Question id="businessZones" title="Em quais bairros você entrega?" divided={false}>
      {state.zones.length > 0 && (
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          {state.zones.map((zone) => (
            <li
              key={zone.id}
              data-zone-id={zone.id}
              class="flex items-center justify-between gap-3 rounded-lg bg-pz-soft py-1.5 pl-3.5 pr-1.5 text-sm"
            >
              <span class="min-w-0">
                <span class="font-medium text-pz-ink">{zone.name}</span>
                <span class="ml-2 text-[13px] text-pz-muted">
                  {zone.fee_cents > 0 ? formatBrlCents(zone.fee_cents) : 'Sem taxa'},{' '}
                  {zone.estimated_minutes} min
                </span>
              </span>
              <Button
                variant="ghost"
                aria-label={`Tirar ${zone.name}`}
                disabled={state.busy}
                onClick={() => actions.onRemoveZone(zone.id)}
              >
                Tirar
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div class="grid items-end gap-3 sm:grid-cols-[1fr_7rem_7rem_auto]">
        <label class={pz.field}>
          Bairro
          <input
            id="newZoneNameInput"
            type="text"
            maxLength={120}
            class={pz.control}
            placeholder="Ex.: Centro"
            value={name}
            onInput={(event) => setName(event.currentTarget.value)}
            onKeyDown={enter}
          />
        </label>
        <label class={pz.field}>
          Taxa (R$)
          <input
            id="newZoneFeeInput"
            type="text"
            inputMode="decimal"
            maxLength={14}
            class={pz.control}
            placeholder="Sem taxa"
            value={fee}
            onInput={(event) => setFee(event.currentTarget.value)}
            onKeyDown={enter}
          />
        </label>
        <label class={pz.field}>
          Chega em (min)
          <input
            id="newZoneMinutesInput"
            type="number"
            min="5"
            max="720"
            class={pz.control}
            value={minutes}
            onInput={(event) => setMinutes(event.currentTarget.value)}
            onKeyDown={enter}
          />
        </label>
        <Button
          id="btnAddDeliveryZone"
          disabled={state.busy || !name.trim()}
          onClick={() => void add()}
        >
          Adicionar
        </Button>
      </div>
    </Question>
  );
}

/** Como o pedido chega ao cliente e o que se combina na entrega. O Pix fica em Recebimentos. */
export function BusinessDeliverySection({ state, actions }: BusinessDeliveryProps) {
  const { draft } = state;
  return (
    <PanelSection title="Entrega" data-business-card="delivery">
      {draft && (
        <>
          <Question id="businessFulfillment" title="O cliente recebe ou busca?" divided={false}>
            <Checks
              name="businessFulfillment"
              values={[
                ...(draft.accepts_delivery ? (['delivery'] as const) : []),
                ...(draft.accepts_pickup ? (['pickup'] as const) : []),
              ]}
              options={[
                { value: 'delivery', label: 'Entrego' },
                { value: 'pickup', label: 'Ele retira' },
              ]}
              onChange={(values) =>
                actions.onChange({
                  accepts_delivery: values.includes('delivery'),
                  accepts_pickup: values.includes('pickup'),
                })
              }
            />
          </Question>
          {draft.accepts_delivery && <Zones state={state} actions={actions} />}
          <label class={`${pz.field} max-w-[12rem]`}>
            Pedido mínimo (R$)
            <input
              id="ordersMinOrderInput"
              type="text"
              inputMode="decimal"
              maxLength={14}
              class={pz.control}
              placeholder="Sem mínimo"
              value={draft.min_order}
              onInput={(event) => actions.onChange({ min_order: event.currentTarget.value })}
              onKeyDown={onEnter(actions.onSave)}
            />
          </label>
          <Question
            id="businessPayOnDelivery"
            title="E para pagar na entrega ou na retirada?"
            divided={false}
          >
            <Checks
              name="businessPayOnDelivery"
              values={[
                ...(draft.accepts_pay_on_delivery ? (['pay'] as const) : []),
                ...(draft.accepts_cash_change ? (['change'] as const) : []),
              ]}
              options={[
                { value: 'pay', label: 'Aceito dinheiro ou cartão' },
                { value: 'change', label: 'A IA pergunta do troco' },
              ]}
              onChange={(values) =>
                actions.onChange({
                  accepts_pay_on_delivery: values.includes('pay'),
                  accepts_cash_change: values.includes('change'),
                })
              }
            />
          </Question>
          <div class="flex justify-end">
            <Button id="btnSaveDelivery" disabled={state.busy} onClick={actions.onSave}>
              {state.busy ? 'Salvando…' : 'Salvar entrega'}
            </Button>
          </div>
        </>
      )}
      {state.error && (
        <p id="businessDeliveryError" role="alert" class="m-0 text-sm text-pz-danger">
          {state.error}
        </p>
      )}
    </PanelSection>
  );
}
