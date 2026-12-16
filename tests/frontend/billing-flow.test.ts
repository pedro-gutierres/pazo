import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { INBOX_HTML } from '../../src/views/inbox';
import { PLANS } from '../../src/billing/plans';
import { panelModule } from '../helpers/panel-scripts';

test('Plans and payment controls belong to their own page', async () => {
  const window = await dom(INBOX_HTML, ['inbox/core', 'inbox/billing']);
  try {
    panelModule(window, 'core/state').currentUser.value = { canManageBilling: true };
    window.fetch = (async () =>
      new Response(JSON.stringify({ enabled: false, plan: 'free', plans: PLANS }))) as any;
    await panelModule(window, 'billing/billing-overview').loadBilling();
    const home = window.document.getElementById('viewAttendance')!,
      plan = window.document.getElementById('viewPlan')!;
    for (const id of [
      'plano',
      'billingAvailability',
      'billingValidity',
      'checkout-free',
      'checkout-pro',
      'checkout-ultra',
      'billingPortal',
    ]) {
      assert.ok(plan.querySelector('#' + id));
      assert.equal(home.querySelector('#' + id), null);
    }
    assert.ok(window.document.querySelector('#accountQuickMenu [data-nav-tab="plan"]'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Plano pago esconde a própria contratação e o Free, e mantém o Ultra disponível', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/billing.js']);
  try {
    const data = {
      enabled: true,
      environment: 'sandbox',
      plan: 'pro',
      plans: PLANS,
      selected: true,
      has_subscription: true,
      status: 'active',
      auto_renew: true,
      renewal_canceled: false,
      can_open_portal: true,
      can_manage_payment_method: true,
      can_select_free: false,
      ends_at: '2026-12-02T16:30:00Z',
      pending: null as any,
    };
    panelModule(window, 'core/state').currentUser.value = {
      canManageWorkspace: true,
      canManageBilling: true,
    };
    // O Plano é do titular: basta ele ter um negócio próprio na conta.
    panelModule(window, 'core/workspaces').availableWorkspaces.value = [
      { id: 'a', slug: 'ws_own', name: 'Negócio', is_owner: true },
    ];
    window.fetch = (async () => new Response(JSON.stringify(data))) as any;
    await panelModule(window, 'billing/billing-overview').loadBilling();
    const node = (id: string) => window.document.getElementById(id)!;
    assert.ok(node('checkout-pro').classList.contains('hidden'));
    assert.ok(node('checkout-free').classList.contains('hidden'));
    assert.equal(node('checkout-free').querySelector('button')!.disabled, true);
    assert.ok(!node('checkout-ultra').classList.contains('hidden'));
    const ultraActions = node('checkout-ultra').querySelectorAll('button');
    assert.equal(ultraActions.length, 1);
    assert.equal(ultraActions[0].getAttribute('data-plan-action'), 'checkout');
    assert.equal(ultraActions[0].disabled, false);
    assert.equal(node('planOffers').dataset.cycle, 'yearly');
    const ultraPrice = window.document.querySelector('[data-plan="ultra"] [data-yearly]')!;
    assert.equal(ultraPrice.textContent, '414,17');
    assert.doesNotMatch(node('planOffers').textContent, /1\.188|2\.388|em uma cobrança/);
    let frame: FrameRequestCallback;
    window.requestAnimationFrame = (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    };
    window.cancelAnimationFrame = () => {};
    panelModule(window, 'billing/billing-overview').setPlanCycle('monthly');
    await panelModule(window, 'billing/billing-overview').loadBilling();
    assert.equal(node('planOffers').dataset.cycle, 'monthly');
    frame!(0);
    frame!(160);
    assert.ok(Number(ultraPrice.textContent) > 414 && Number(ultraPrice.textContent) < 497);
    frame!(320);
    assert.equal(ultraPrice.textContent, '497');
    panelModule(window, 'billing/billing-overview').setPlanCycle('yearly');
    frame!(400);
    frame!(720);
    assert.equal(ultraPrice.textContent, '414,17');
    assert.ok(node('billingValidity').textContent.includes('13:30'));
    assert.equal(node('billingNextLabel').textContent, 'Próxima renovação do Pro');
    assert.equal(node('billingPortal').textContent, 'Gerenciar cobrança na Stripe');
    assert.equal(node('billingUpdatePaymentMethod').textContent, 'Alterar cartão');
    assert.equal(node('billingRenewalAction').textContent, 'Desativar renovação');
    data.pending = { plan: 'ultra', effective_at: data.ends_at, status: 'applied' };
    await panelModule(window, 'billing/billing-overview').loadBilling();
    assert.equal(node('billingNextLabel').textContent, 'Troca agendada para o Ultra');
    assert.ok(node('checkout-ultra').classList.contains('hidden'));
    assert.equal(node('plan-ultra-badge').textContent, 'Troca agendada');
    data.auto_renew = false;
    data.renewal_canceled = true;
    data.pending = null;
    await panelModule(window, 'billing/billing-overview').loadBilling();
    assert.equal(node('billingNextLabel').textContent, 'Renovação desativada');
    assert.match(node('billingNextDetails').textContent, /sem nova cobrança automática/);
    assert.equal(node('billingRenewalAction').textContent, 'Reativar renovação');
    assert.ok(!node('viewPlan').textContent.toLowerCase().includes('assinatura'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Checkout em card flutuante abre no próprio painel, monta Stripe Payment Element e confirma localmente', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/billing.js']);
  try {
    const requests: any[] = [];
    let billingState: any = {
      enabled: true,
      environment: 'sandbox',
      publishable_key: 'pk_test_mock',
      plans: PLANS,
      plan: 'free',
      selected: false,
      has_subscription: false,
      can_open_portal: false,
      can_manage_payment_method: false,
      can_select_free: true,
      ends_at: null,
      pending: null,
    };
    let mountedTarget = '',
      confirmedCalls = 0;
    panelModule(window, 'core/state').currentUser.value = {
      canManageWorkspace: true,
      canManageBilling: true,
    };
    window.Stripe = (key: string) => ({
      initCheckoutElementsSdk: async ({ clientSecret }: any) => {
        assert.equal(key, 'pk_test_mock');
        assert.equal(clientSecret, 'cs_test_secret');
        return {
          createPaymentElement: () => ({
            mount: (selector: string) => {
              mountedTarget = selector;
            },
            destroy() {},
          }),
          loadActions: async () => ({
            actions: {
              confirm: async ({ redirect }: any) => {
                assert.equal(redirect, 'if_required');
                confirmedCalls++;
                return {};
              },
            },
          }),
        };
      },
    });
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/billing') return new Response(JSON.stringify(billingState));
      const body = JSON.parse(String(init?.body || '{}'));
      requests.push({ url, ...body });
      if (url === '/api/billing/preview')
        return new Response(
          JSON.stringify({
            plan: 'pro',
            offer_id: 'pro-v1',
            cycle: body.cycle,
            amount: PLANS.pro[body.cycle as 'monthly' | 'yearly'],
            scheduled: false,
          }),
        );
      if (url === '/api/billing/checkout')
        return new Response(
          JSON.stringify({
            sessionId: 'cs_test_123',
            clientSecret: 'cs_test_secret',
            publishableKey: 'pk_test_mock',
            environment: 'sandbox',
          }),
        );
      if (url === '/api/billing/confirm') {
        billingState = {
          ...billingState,
          plan: 'pro',
          billing_cycle: 'yearly',
          selected: true,
          has_subscription: true,
          ends_at: '2027-12-01T00:00:00Z',
        };
        return new Response(
          JSON.stringify({ confirmed: true, plan: 'pro', ends_at: '2027-12-01T00:00:00Z' }),
        );
      }
      throw new Error('Unexpected fetch ' + url);
    }) as any;

    await panelModule(window, 'billing/billing-overview').loadBilling();
    await panelModule(window, 'billing/checkout').openPazoCheckout('pro');
    const modal = window.document.getElementById('billingCheckoutModal')!;
    assert.ok(!modal.classList.contains('hidden'));
    assert.equal(mountedTarget, '#billingPaymentElement');
    assert.ok(
      !window.document.getElementById('billingPaymentElementWrap')!.classList.contains('hidden'),
    );
    assert.deepEqual(requests, [
      { url: '/api/billing/preview', plan: 'pro', cycle: 'yearly' },
      { url: '/api/billing/checkout', plan: 'pro', cycle: 'yearly', offer_id: 'pro-v1' },
    ]);

    await panelModule(window, 'billing/checkout').submitBillingCheckout();
    assert.equal(confirmedCalls, 1);
    assert.deepEqual(requests.at(-1), { url: '/api/billing/confirm', session_id: 'cs_test_123' });
    assert.ok(modal.classList.contains('hidden'));
    assert.equal(window.document.getElementById('billingCurrentPlan')!.textContent, 'Plano Pro');
  } finally {
    await window.happyDOM.close();
  }
});

test('Troca agendada e atualização de cartão funcionam via cards flutuantes sem sair do painel', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/billing.js']);
  try {
    const requests: any[] = [];
    let setupConfirmed = 0;
    const billingState = {
      enabled: true,
      environment: 'sandbox',
      publishable_key: 'pk_test_mock',
      plans: PLANS,
      plan: 'pro',
      billing_cycle: 'monthly',
      selected: true,
      has_subscription: true,
      status: 'active',
      auto_renew: true,
      can_open_portal: true,
      can_manage_payment_method: true,
      can_select_free: false,
      ends_at: '2026-12-30T12:00:00Z',
      pending: null,
    };
    panelModule(window, 'core/state').currentUser.value = {
      canManageWorkspace: true,
      canManageBilling: true,
    };
    window.Stripe = () => ({
      elements: () => ({ create: () => ({ mount() {}, destroy() {} }) }),
      confirmSetup: async ({ redirect }: any) => {
        assert.equal(redirect, 'if_required');
        setupConfirmed++;
        return { setupIntent: { id: 'seti_test_1' } };
      },
    });
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/billing') return new Response(JSON.stringify(billingState));
      const body = JSON.parse(String(init?.body || '{}'));
      requests.push({ url, ...body });
      if (url === '/api/billing/preview')
        return new Response(
          JSON.stringify({
            plan: 'ultra',
            offer_id: 'ultra-v1',
            cycle: 'yearly',
            amount: 497000,
            next_amount: 497000,
            scheduled: true,
            effective_at: billingState.ends_at,
            fingerprint: 'fp_test',
          }),
        );
      if (url === '/api/billing/checkout')
        return new Response(
          JSON.stringify({ success: true, scheduled: true, effective_at: billingState.ends_at }),
        );
      if (url === '/api/billing/payment-method')
        return new Response(
          JSON.stringify({
            setupIntentId: 'seti_test_1',
            clientSecret: 'seti_secret',
            publishableKey: 'pk_test_mock',
            environment: 'sandbox',
          }),
        );
      if (url === '/api/billing/payment-method/confirm')
        return new Response(JSON.stringify({ success: true }));
      throw new Error('Unexpected fetch ' + url);
    }) as any;

    await panelModule(window, 'billing/billing-overview').loadBilling();
    await panelModule(window, 'billing/checkout').openPazoCheckout('ultra');
    assert.ok(
      !window.document.getElementById('billingCheckoutModal')!.classList.contains('hidden'),
    );
    assert.ok(
      window.document.getElementById('billingPaymentElementWrap')!.classList.contains('hidden'),
    );
    await panelModule(window, 'billing/checkout').submitBillingCheckout();
    assert.deepEqual(requests.slice(0, 2), [
      { url: '/api/billing/preview', plan: 'ultra', cycle: 'yearly' },
      {
        url: '/api/billing/checkout',
        plan: 'ultra',
        cycle: 'yearly',
        offer_id: 'ultra-v1',
        fingerprint: 'fp_test',
      },
    ]);
    assert.ok(window.document.getElementById('billingCheckoutModal')!.classList.contains('hidden'));

    await panelModule(window, 'billing/payment-method').openPaymentMethodModal();
    const pmModal = window.document.getElementById('billingPaymentMethodModal')!;
    assert.ok(!pmModal.classList.contains('hidden'));
    await panelModule(window, 'billing/payment-method').submitPaymentMethodModal();
    assert.equal(setupConfirmed, 1);
    assert.deepEqual(requests.at(-1), {
      url: '/api/billing/payment-method/confirm',
      setup_intent_id: 'seti_test_1',
    });
    assert.ok(pmModal.classList.contains('hidden'));
  } finally {
    await window.happyDOM.close();
  }
});
