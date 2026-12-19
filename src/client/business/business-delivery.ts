import { signal } from '@preact/signals';
import type { OrderDeliveryZone, OrdersAttendanceConfig } from '../../shared/orders-contract';
import { dashboardContext } from '../core/context';
import { showToast } from '../core/feedback';
import { registerPendingEdit } from '../core/pending-edits';
import { currentAccess } from '../core/state';
import { ordersApi } from '../verticals/orders/orders-api';
import { typedCents } from './business-money';
import type {
  BusinessDeliveryProps,
  DeliveryDraft,
  DeliveryState,
} from './business-delivery-section';

// Entrega e pagamento na hora, em Configurações: só nos negócios que recebem pedidos.
const deliveryState = signal<DeliveryState | null>(null);
let saved: DeliveryDraft | null = null;

const pick = (config: OrdersAttendanceConfig): DeliveryDraft => ({
  accepts_delivery: config.accepts_delivery,
  accepts_pickup: config.accepts_pickup,
  accepts_pay_on_delivery: config.accepts_pay_on_delivery,
  accepts_cash_change: config.accepts_cash_change,
  min_order: config.min_order_cents
    ? (config.min_order_cents / 100).toFixed(2).replace('.', ',')
    : '',
});

const isDirty = () => {
  const draft = deliveryState.value?.draft;
  return Boolean(
    draft &&
      saved &&
      (Object.keys(draft) as (keyof DeliveryDraft)[]).some((key) => draft[key] !== saved![key]),
  );
};

const set = (patch: Partial<DeliveryState>) => {
  if (deliveryState.value) deliveryState.value = { ...deliveryState.value, ...patch };
};

export async function loadDelivery() {
  if (currentAccess.value?.vertical !== 'orders') {
    deliveryState.value = null;
    return;
  }
  // O que a pessoa está digitando não é trocado pelo que chega depois.
  if (isDirty()) return;
  try {
    const { attendance, zones } = await ordersApi.getAttendance();
    saved = pick(attendance);
    deliveryState.value = { draft: saved, zones, busy: false, error: '' };
  } catch {
    deliveryState.value = {
      draft: null,
      zones: [],
      busy: false,
      error: 'Não consegui abrir a entrega. Recarregue a página.',
    };
  }
}

/** Grava e devolve se deu certo; o erro fica junto dos campos. */
async function attempt(work: () => Promise<void>): Promise<boolean> {
  if (!deliveryState.value?.draft || deliveryState.value.busy) return false;
  set({ busy: true, error: '' });
  try {
    await work();
    set({ busy: false });
    return true;
  } catch (error) {
    set({
      busy: false,
      error: error instanceof Error ? error.message : 'Não consegui salvar. Tente de novo.',
    });
    return false;
  }
}

const saveDelivery = () =>
  attempt(async () => {
    const { min_order, ...choices } = deliveryState.value!.draft!;
    const { attendance } = await ordersApi.saveAttendance({
      ...choices,
      min_order_cents: typedCents(min_order),
    });
    saved = pick(attendance);
    set({ draft: saved });
    showToast('Entrega atualizada.', 'emerald');
  });

const setZones = (change: (zones: OrderDeliveryZone[]) => OrderDeliveryZone[]) =>
  set({ zones: change(deliveryState.value!.zones) });

export function deliveryProps(): BusinessDeliveryProps | undefined {
  if (!deliveryState.value) return undefined;
  return {
    state: deliveryState.value,
    actions: {
      onChange: (patch) => set({ draft: { ...deliveryState.value!.draft!, ...patch }, error: '' }),
      onSave: () => void saveDelivery(),
      onAddZone: ({ name, fee, minutes }) =>
        attempt(async () => {
          const { zone } = await ordersApi.createZone({
            name,
            fee_cents: typedCents(fee),
            estimated_minutes: minutes,
            active: true,
          });
          setZones((zones) => [...zones, zone]);
        }),
      onRemoveZone: (id) =>
        void attempt(async () => {
          await ordersApi.deleteZone(id);
          setZones((zones) => zones.filter((zone) => zone.id !== id));
        }),
    },
  };
}

export function onDeliveryChange(redraw: () => void) {
  deliveryState.subscribe(() => redraw());
}

registerPendingEdit({
  id: 'business-delivery',
  screenKey: 'workspace-settings',
  sectionLabel: 'Entrega',
  workspaceSlug: dashboardContext.workspaceSlug || '',
  isDirty,
  isSaving: () => deliveryState.value?.busy === true,
  canSave: () => true,
  save: saveDelivery,
  discard: () => set({ draft: saved, error: '' }),
});
