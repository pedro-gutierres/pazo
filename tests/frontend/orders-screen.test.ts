import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import { buildOrderPrintHtml } from '../../src/client/verticals/orders/orders-print';
import {
  OrdersScreen,
  type OrdersScreenActions,
  type OrdersScreenState,
} from '../../src/client/verticals/orders/orders-screen';
import type { OrderRecord } from '../../src/shared/orders-contract';
import { preactDom } from '../helpers/preact-dom';

function sampleOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord-1',
    order_number: 12,
    contact_id: 'ct-1',
    conversation_id: 'conv-1',
    channel: 'whatsapp',
    customer_name: 'Ana Souza',
    customer_phone: '11999998888',
    customer_email: 'ana@gmail.com',
    status: 'new',
    fulfillment_type: 'delivery',
    delivery_zone_id: 'z-1',
    delivery_zone_name: 'Centro',
    delivery_address_id: null,
    delivery_address_text: 'Rua das Flores, 123, Centro',
    scheduled_for: null,
    subtotal_cents: 8600,
    delivery_fee_cents: 800,
    total_cents: 9400,
    payment_method: 'pix',
    payment_status: 'informed',
    change_for_cents: null,
    deposit_cents: null,
    notes: 'Tocar interfone 2',
    created_at: '2026-12-07 19:20:00',
    updated_at: '2026-12-07 19:20:00',
    prepared_at: null,
    dispatched_at: null,
    completed_at: null,
    canceled_at: null,
    items: [
      {
        id: 'item-1',
        order_id: 'ord-1',
        catalog_item_id: 'pizza-g',
        name: 'Pizza Grande',
        quantity: 1,
        unit_price_cents: 7200,
        total_cents: 7200,
        options: [
          { group_name: 'Sabores', option_name: 'Calabresa', price_cents: 5500, half: true },
          { group_name: 'Sabores', option_name: 'Frango', price_cents: 6200, half: true },
          { group_name: 'Borda', option_name: 'Cheddar', price_cents: 1000 },
        ],
        notes: 'Sem cebola',
        position: 0,
      },
    ],
    proof: {
      charge_id: 'ch-1',
      charge_status: 'informed',
      amount_cents: 9400,
      proof_reference: 'E1234567890',
      recipient_name: 'Pizzaria Bella',
      paid_at: '2026-12-07T19:21:00-03:00',
      warnings: [],
    },
    ...overrides,
  };
}

function noopActions(overrides: Partial<OrdersScreenActions> = {}): OrdersScreenActions {
  return {
    onFilter: () => {},
    onToggleSound: () => {},
    onRefresh: () => {},
    onAdvanceStatus: () => {},
    onCancelOrder: () => {},
    onConfirmPayment: () => {},
    onPrintOrder: () => {},
    onCreateOrder: async () => true,
    onOpenMenu: () => {},
    onOpenAttendance: () => {},
    ...overrides,
  };
}

test('Tela de Pedidos exibe colunas, meio a meio, conferência de comprovante e avanço em um toque', () => {
  const { document, cleanup } = preactDom();
  try {
    const root = document.createElement('div');
    document.body.appendChild(root);
    let advanced: [string, string] | null = null;
    let confirmed: [string, boolean] | null = null;

    const state: OrdersScreenState = {
      loading: false,
      error: '',
      orders: [sampleOrder()],
      zones: [],
      filter: 'active',
      soundEnabled: true,
      busyOrderId: null,
      creating: false,
    };

    render(
      h(OrdersScreen, {
        state,
        actions: noopActions({
          onAdvanceStatus: (id, status) => {
            advanced = [id, status];
          },
          onConfirmPayment: (chargeId, ok) => {
            confirmed = [chargeId, ok];
          },
        }),
      }),
      root,
    );

    assert.ok(root.textContent?.includes('#12'));
    assert.ok(root.textContent?.includes('½ Calabresa'));
    assert.ok(root.textContent?.includes('½ Frango'));
    assert.ok(root.textContent?.includes('Pagamento informado — conferir'));

    const advanceBtn = root.querySelector('[data-advance-order="ord-1"]') as HTMLButtonElement;
    assert.ok(advanceBtn);
    assert.equal(advanceBtn.textContent?.trim(), 'Começar preparo');
    advanceBtn.click();
    assert.deepEqual(advanced, ['ord-1', 'preparing']);

    const confirmBtn = root.querySelector(
      '[data-confirm-order-payment="ch-1"]',
    ) as HTMLButtonElement;
    assert.ok(confirmBtn);
    confirmBtn.click();
    assert.deepEqual(confirmed, ['ch-1', true]);
  } finally {
    cleanup();
  }
});

test('Cartão do pedido mostra o e-mail do cliente quando ele passou', () => {
  const { document, cleanup } = preactDom();
  try {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const state: OrdersScreenState = {
      loading: false,
      error: '',
      orders: [sampleOrder(), sampleOrder({ id: 'ord-2', order_number: 13, customer_email: null })],
      zones: [],
      filter: 'active',
      soundEnabled: true,
      busyOrderId: null,
      creating: false,
    };
    render(h(OrdersScreen, { state, actions: noopActions() }), root);
    assert.equal(root.textContent?.split('ana@gmail.com').length, 2);
  } finally {
    cleanup();
  }
});

test('Tela de Pedidos vazia ensina o próximo passo e impressão gera comanda completa', () => {
  const { document, cleanup } = preactDom();
  try {
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(
      h(OrdersScreen, {
        state: {
          loading: false,
          error: '',
          orders: [],
          zones: [],
          filter: 'active',
          soundEnabled: true,
          busyOrderId: null,
          creating: false,
        },
        actions: noopActions(),
      }),
      root,
    );
    assert.ok(root.textContent?.includes('Os pedidos que a IA fechar aparecem aqui'));

    const ticket = buildOrderPrintHtml(sampleOrder(), 'Pizzaria Bella');
    assert.match(ticket, /PEDIDO #12/);
    assert.match(ticket, /½ Calabresa/);
    assert.match(ticket, /R\$ 94,00/);
  } finally {
    cleanup();
  }
});

test('Quem só acompanha vê os pedidos, mas não muda nem cobra', () => {
  const { document, cleanup } = preactDom();
  try {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const draw = (orders: OrderRecord[]) =>
      render(
        h(OrdersScreen, {
          state: {
            viewOnly: true,
            loading: false,
            error: '',
            orders,
            zones: [],
            filter: 'active',
            soundEnabled: true,
            busyOrderId: null,
            creating: false,
          },
          actions: noopActions({ onSendPaymentLink: () => {} } as Partial<OrdersScreenActions>),
        }),
        root,
      );
    draw([sampleOrder()]);
    assert.match(root.textContent!, /Ana Souza/);
    assert.equal(root.querySelector('#btnNewManualOrder'), null);
    assert.equal(root.querySelector('[data-confirm-order-payment]'), null);
    assert.doesNotMatch(root.textContent!, /Não recebi|Cancelar|Mandar link/);
    draw([]);
    assert.match(root.textContent!, /Nenhum pedido ainda/);
    assert.doesNotMatch(root.textContent!, /Testar|Cadastrar/);
  } finally {
    cleanup();
  }
});
