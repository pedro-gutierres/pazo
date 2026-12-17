import { resolveCharge } from '../../payments/payment-charges';
import { h } from 'preact';
import type {
  ManualOrderInput,
  OrderDeliveryZone,
  OrderStatus,
} from '../../../shared/orders-contract';
import { mountScreen } from '../../components';
import { showToast } from '../../core/feedback';
import { selectNavigationTab } from '../../core/router';
import { registerScreen } from '../../core/screens';
import { currentAccess, currentConfig, viewOnly } from '../../core/state';
import { firstOfferTab } from '../../../shared/business-presets';
import { dashboardMounts } from '../../dashboard/mounts';
import { confirmAction } from '../../ui/confirmation-ui';
import {
  copyPaymentLink,
  paymentLinksAvailable,
  sendPaymentLink,
} from '../../payments/payment-links';
import { ordersApi } from './orders-api';
import { printOrderTicket } from './orders-print';
import { OrdersScreen, type OrdersFilter, type OrdersScreenState } from './orders-screen';
import { playNewOrderAlert } from './orders-sound';

const POLL_INTERVAL_MS = 15_000;

let state: OrdersScreenState = {
  loading: false,
  error: '',
  orders: [],
  zones: [],
  filter: 'active',
  soundEnabled: true,
  busyOrderId: null,
  creating: false,
  canSendPaymentLink: false,
};

let knownNewIds = new Set<string>();
let pollTimer: number | null = null;
let loadedOnce = false;

function paint() {
  const root = dashboardMounts.ordersRoot;
  if (!root) return;
  mountScreen(
    root,
    h(OrdersScreen, {
      state: { ...state, viewOnly: viewOnly.value },
      actions: {
        onFilter: (filter: OrdersFilter) => {
          state = { ...state, filter };
          paint();
        },
        onToggleSound: () => {
          state = { ...state, soundEnabled: !state.soundEnabled };
          paint();
        },
        onRefresh: () => void fetchOrders(false),
        onAdvanceStatus: (orderId, status) => void handleStatusChange(orderId, status),
        onCancelOrder: (orderId) => void handleCancel(orderId),
        onConfirmPayment: (chargeId, confirm) => void handlePayment(chargeId, confirm),
        onSendPaymentLink: (orderId) => void handleSendLink(orderId),
        onPrintOrder: (order) =>
          printOrderTicket(order, currentConfig.value?.business_name || 'Pedido'),
        onCreateOrder: (input) => handleCreateOrder(input),
        onOpenMenu: () =>
          selectNavigationTab(firstOfferTab(currentAccess.value?.preset_id) ?? 'cardapio'),
        onOpenAttendance: () => selectNavigationTab('atendimento'),
      },
    }),
  );
}

async function fetchOrders(silent = false) {
  if (!silent) {
    state = { ...state, loading: true, error: '' };
    paint();
  }
  try {
    const [{ orders }, zonesRes, canSendPaymentLink] = await Promise.all([
      ordersApi.listOrders(),
      loadedOnce ? Promise.resolve({ zones: state.zones }) : ordersApi.listZones(),
      loadedOnce ? Promise.resolve(state.canSendPaymentLink) : paymentLinksAvailable(),
    ]);
    const nextNewIds = new Set(orders.filter((o) => o.status === 'new').map((o) => o.id));
    if (loadedOnce && state.soundEnabled) {
      const hasFresh = [...nextNewIds].some((id) => !knownNewIds.has(id));
      if (hasFresh) playNewOrderAlert();
    }
    knownNewIds = nextNewIds;
    loadedOnce = true;
    state = {
      ...state,
      loading: false,
      error: '',
      orders,
      zones: zonesRes.zones as OrderDeliveryZone[],
      canSendPaymentLink,
    };
  } catch (err) {
    state = {
      ...state,
      loading: false,
      error: err instanceof Error ? err.message : 'Não consegui carregar os pedidos.',
    };
  }
  paint();
}

async function handleStatusChange(orderId: string, status: OrderStatus) {
  if (state.busyOrderId) return;
  state = { ...state, busyOrderId: orderId, error: '' };
  paint();
  try {
    const { order } = await ordersApi.advanceStatus(orderId, status);
    state = {
      ...state,
      busyOrderId: null,
      orders: state.orders.map((item) => (item.id === order.id ? order : item)),
    };
    showToast(`Pedido #${order.order_number} atualizado.`, 'emerald');
  } catch (err) {
    state = {
      ...state,
      busyOrderId: null,
      error: err instanceof Error ? err.message : 'Não consegui atualizar o pedido.',
    };
  }
  paint();
}

async function handleCancel(orderId: string) {
  const order = state.orders.find((o) => o.id === orderId);
  const confirmed = await confirmAction({
    title: `Cancelar pedido #${order?.order_number ?? ''}?`,
    message: 'O pedido sai da fila de preparo e vai para Cancelados.',
    action: 'Cancelar pedido',
  });
  if (!confirmed) return;
  await handleStatusChange(orderId, 'canceled');
}

async function handlePayment(chargeId: string, confirm: boolean) {
  const order = state.orders.find((o) => o.proof?.charge_id === chargeId);
  state = { ...state, busyOrderId: order?.id ?? chargeId, error: '' };
  paint();
  try {
    await resolveCharge(chargeId, confirm);
    showToast(
      confirm ? 'Pagamento confirmado.' : 'Pagamento marcado como não recebido.',
      'emerald',
    );
    await fetchOrders(true);
  } catch (err) {
    state = {
      ...state,
      error: err instanceof Error ? err.message : 'Não consegui atualizar o pagamento.',
    };
  } finally {
    state = { ...state, busyOrderId: null };
    paint();
  }
}

async function handleSendLink(orderId: string) {
  if (state.busyOrderId) return;
  state = { ...state, busyOrderId: orderId, error: '' };
  paint();
  try {
    const result = await sendPaymentLink('order', orderId);
    if (result.sent) showToast('Link mandado na conversa.', 'emerald');
    else await copyPaymentLink(result.url);
  } catch (err) {
    state = {
      ...state,
      error: err instanceof Error ? err.message : 'Não deu para mandar o link agora.',
    };
  } finally {
    state = { ...state, busyOrderId: null };
    paint();
  }
}

async function handleCreateOrder(input: ManualOrderInput): Promise<boolean> {
  state = { ...state, creating: true, error: '' };
  paint();
  try {
    const { order } = await ordersApi.createOrder(input);
    knownNewIds.add(order.id);
    state = {
      ...state,
      creating: false,
      orders: [order, ...state.orders],
    };
    showToast(`Pedido #${order.order_number} anotado.`, 'emerald');
    paint();
    return true;
  } catch (err) {
    state = {
      ...state,
      creating: false,
      error: err instanceof Error ? err.message : 'Não consegui anotar o pedido.',
    };
    paint();
    return false;
  }
}

function startPolling() {
  if (pollTimer !== null || typeof window === 'undefined') return;
  pollTimer = window.setInterval(() => {
    if (document.hidden || document.body.dataset.view !== 'pedidos') return;
    void fetchOrders(true);
  }, POLL_INTERVAL_MS);
}

export async function loadOrdersPage(): Promise<void> {
  startPolling();
  await fetchOrders(false);
}

registerScreen('pedidos', () => loadOrdersPage());
