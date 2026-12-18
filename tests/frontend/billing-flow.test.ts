import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { INBOX_HTML } from '../../src/views/inbox';
import { PLANS } from '../../src/billing/plans';
import { panelModule } from '../helpers/panel-scripts';
import { isVisible } from '../helpers/visibility';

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
      'billingCurrentPlan',
      'billingAvailability',
      'checkout-pro',
      'checkout-ultra',
    ]) {
      assert.ok(plan.querySelector('#' + id));
      assert.equal(home.querySelector('#' + id), null);
    }
    assert.ok(window.document.querySelector('#accountQuickMenu [data-nav-tab="plan"]'));
  } finally {
    await window.happyDOM.close();
  }
});

const paidPro = {
  enabled: true,
  environment: 'sandbox',
  plan: 'pro',
  billing_cycle: 'monthly',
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
const savedCard = (id: string, last4: string, main: boolean) => ({
  id,
  kind: 'card',
  brand: 'visa',
  last4,
  exp_month: 8,
  exp_year: 2031,
  main,
  removable: !main,
});

async function paidPage() {
  const window = await dom(INBOX_HTML, ['public/js/inbox/billing.js']);
  panelModule(window, 'core/state').currentUser.value = {
    canManageWorkspace: true,
    canManageBilling: true,
  };
  // O Plano é do titular: basta ele ter um negócio próprio na conta.
  panelModule(window, 'core/workspaces').availableWorkspaces.value = [
    { id: 'a', slug: 'ws_own', name: 'Negócio', is_owner: true },
  ];
  const overview = panelModule(window, 'billing/billing-overview');
  const node = (id: string) => window.document.getElementById(id) as any;
  return { window, overview, node };
}

test('Quem paga muda de plano numa janela, na frequência que já usa, com o preço animado', async () => {
  const { window, overview, node } = await paidPage();
  try {
    const data = { ...paidPro };
    window.fetch = (async (url: string) =>
      Response.json(url === '/api/billing' ? data : { methods: [], invoices: [] })) as any;
    await overview.loadBilling();
    assert.equal(node('planOffers'), null);
    assert.equal(node('billingNextLabel').textContent, 'Próxima cobrança');
    node('billingChangePlan').click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(node('billingPlansDialog').open, true);
    assert.equal(node('planOffers').dataset.cycle, 'monthly');
    assert.equal(node('checkout-pro'), null);
    assert.equal(node('checkout-free'), null);
    assert.equal(node('checkout-ultra').disabled, false);

    const ultraPrice = window.document.querySelector('[data-plan="ultra"] [data-plan-price]')!;
    assert.equal(ultraPrice.textContent, '497');
    let frame: FrameRequestCallback;
    window.requestAnimationFrame = (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    };
    window.cancelAnimationFrame = () => {};
    overview.setPlanCycle('yearly');
    frame!(0);
    frame!(160);
    assert.ok(Number(ultraPrice.textContent) > 414 && Number(ultraPrice.textContent) < 497);
    frame!(320);
    assert.equal(ultraPrice.textContent, '414,17');
    assert.equal(node('checkout-pro').textContent, 'Passar para o anual');

    data.pending = { plan: 'ultra', effective_at: data.ends_at, status: 'applied' };
    await overview.loadBilling();
    assert.equal(node('billingNextLabel').textContent, 'Troca para o Ultra');
    assert.equal(node('checkout-ultra'), null);
    assert.equal(node('plan-ultra-badge').textContent, 'Troca agendada');
    assert.equal(node('billingUndoPlanChange').textContent, 'Desfazer troca');

    Object.assign(data, { auto_renew: false, renewal_canceled: true, pending: null });
    await overview.loadBilling();
    assert.equal(node('billingNextLabel').textContent, 'Renovação desativada');
    assert.match(node('billingNextDetails').textContent, /até 2 de dezembro.*volta ao Free/);
    assert.equal(node('billingRenewalAction').textContent, 'Reativar renovação');
    assert.ok(!node('viewPlan').textContent.toLowerCase().includes('assinatura'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Cartões e faturas chegam depois do plano, e trocar ou remover atualiza a lista', async () => {
  const { window, overview, node } = await paidPage();
  try {
    let methods = [savedCard('pm_a', '4242', true), savedCard('pm_b', '1111', false)];
    let down = true;
    const sent: unknown[] = [];
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/billing') return Response.json(paidPro);
      if (url === '/api/billing/payments')
        return down
          ? Response.json({ error: 'Falhou' }, { status: 502 })
          : Response.json({ methods, invoices: [] });
      sent.push([url, JSON.parse(String(init?.body))]);
      methods = url.endsWith('/remove')
        ? methods.filter((method) => method.main)
        : methods.map((method) => savedCard(method.id, method.last4, !method.main)).reverse();
      return Response.json({ success: true });
    }) as any;
    await overview.loadBilling();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(node('billingCurrentPlan').textContent, 'Plano Pro');
    down = false;
    node('billingPaymentsFailed').querySelector('button').click();
    await window.happyDOM.whenAsyncComplete();

    const choose = async (id: string, label: string) => {
      const items = [...node(`payment-method-${id}`).querySelectorAll('button')] as any[];
      items.find((item) => item.textContent === label).click();
      await window.happyDOM.whenAsyncComplete();
    };
    await choose('pm_b', 'Usar como principal');
    const main = () => window.document.querySelector('[data-payment-method]')!;
    assert.match(main().textContent!, /1111.*Principal/);

    await choose('pm_a', 'Remover');
    const confirmation = node('pazoConfirmDialog');
    assert.match(confirmation.textContent, /Remover Visa final 4242\?/);
    const confirm = [...confirmation.querySelectorAll('button')].find(
      (button: any) => button.textContent === 'Remover',
    ) as any;
    confirm.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.querySelectorAll('[data-payment-method]').length, 1);
    assert.deepEqual(sent, [
      ['/api/billing/payment-method/default', { id: 'pm_b' }],
      ['/api/billing/payment-method/remove', { id: 'pm_a' }],
    ]);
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
      if (url === '/api/billing/payments') return Response.json({ methods: [], invoices: [] });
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
    assert.equal(isVisible(modal), true);
    assert.equal(mountedTarget, '#billingPaymentElement');
    assert.equal(isVisible(window.document.getElementById('billingPaymentElementWrap')), true);
    assert.deepEqual(requests, [
      { url: '/api/billing/preview', plan: 'pro', cycle: 'yearly' },
      { url: '/api/billing/checkout', plan: 'pro', cycle: 'yearly', offer_id: 'pro-v1' },
    ]);

    await panelModule(window, 'billing/checkout').submitBillingCheckout();
    assert.equal(confirmedCalls, 1);
    assert.deepEqual(requests.at(-1), { url: '/api/billing/confirm', session_id: 'cs_test_123' });
    assert.equal(isVisible(modal), false);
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
      if (url === '/api/billing/payments') return Response.json({ methods: [], invoices: [] });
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
    assert.equal(isVisible(window.document.getElementById('billingCheckoutModal')), true);
    assert.equal(isVisible(window.document.getElementById('billingPaymentElementWrap')), false);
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
    assert.equal(isVisible(window.document.getElementById('billingCheckoutModal')), false);

    await panelModule(window, 'billing/payment-method').openPaymentMethodModal();
    const pmModal = window.document.getElementById('billingPaymentMethodModal')!;
    assert.equal(isVisible(pmModal), true);
    await panelModule(window, 'billing/payment-method').submitPaymentMethodModal();
    assert.equal(setupConfirmed, 1);
    assert.deepEqual(requests.at(-1), {
      url: '/api/billing/payment-method/confirm',
      setup_intent_id: 'seti_test_1',
    });
    assert.equal(isVisible(pmModal), false);
  } finally {
    await window.happyDOM.close();
  }
});
