import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  BillingScreen,
  type BillingScreenActions,
  type BillingScreenState,
  nextCharge,
} from '../../src/client/billing/billing-screen';
import type { BillingSummary } from '../../src/billing/billing-contract';
import { PLANS } from '../../src/billing/plans';
import { preactDom } from '../helpers/preact-dom';
import { isVisible } from '../helpers/visibility';

const cards = [
  { tier: 'free', name: 'Free', yearly: 0, monthly: 0, features: ['Uma agenda'] },
  { tier: 'pro', name: 'Pro', yearly: 124.17, monthly: 149, features: ['Mais respostas'] },
  { tier: 'ultra', name: 'Ultra', yearly: 414.17, monthly: 497, features: ['Tudo'] },
];

const paidPro = {
  enabled: true,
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
  usage: {
    reset_at: '2026-12-02T16:30:00Z',
    used: { responses: 10, transcription: 90, images: 0, voice: 0 },
    available: { responses: 990, transcription: null, images: 50, voice: 600 },
  },
} as unknown as BillingSummary;

function actionsSpy() {
  const calls: Array<[string, ...unknown[]]> = [];
  const actions: BillingScreenActions = {
    createBusiness: () => calls.push(['createBusiness']),
    setCycle: (cycle) => calls.push(['setCycle', cycle]),
    checkout: (tier) => calls.push(['checkout', tier]),
    updatePaymentMethod: () => calls.push(['updatePaymentMethod']),
    toggleRenewal: () => calls.push(['toggleRenewal']),
    openPortal: () => calls.push(['openPortal']),
    undoPlanChange: () => calls.push(['undoPlanChange']),
    acceptOffer: () => calls.push(['acceptOffer']),
  };
  return { calls, actions };
}

const state = (patch: Partial<BillingScreenState> = {}): BillingScreenState => ({
  cards,
  prices: {},
  cycle: 'yearly',
  data: null,
  canManage: true,
  needsBusiness: false,
  failed: false,
  openingPortal: false,
  ...patch,
});

test('Plano sem negócio mostra os planos e leva à criação, sem inventar um plano atual', () => {
  const dom = preactDom();
  const spy = actionsSpy();
  try {
    render(
      h(BillingScreen, {
        state: state({ needsBusiness: true, canManage: false }),
        actions: spy.actions,
      }),
      dom.container,
    );
    const notice = dom.document.getElementById('billingNeedsBusiness')!;
    assert.match(notice.textContent!, /crie um negócio primeiro/);
    assert.equal(dom.document.getElementById('billingCurrentPlan'), null);
    assert.equal(
      dom.document.querySelector<HTMLButtonElement>('#checkout-pro button')!.disabled,
      true,
    );
    notice.querySelector('button')!.click();
    assert.deepEqual(spy.calls, [['createBusiness']]);
  } finally {
    dom.cleanup();
  }
});

test('Plano antes da carga mostra os planos com as ações desabilitadas', () => {
  const dom = preactDom();
  try {
    render(h(BillingScreen, { state: state(), actions: actionsSpy().actions }), dom.container);
    const node = (id: string) => dom.document.getElementById(id)!;
    assert.equal(node('billingValidity').textContent, 'Consultando...');
    assert.equal(isVisible(node('billingPortalActions')), false);
    for (const tier of ['free', 'pro', 'ultra']) {
      assert.equal(node(`checkout-${tier}`).querySelector('button')!.disabled, true);
      assert.equal(isVisible(node(`checkout-${tier}`)), true);
    }
    assert.equal(dom.document.getElementById('billingQuota'), null);
    assert.equal(isVisible(node('billingCheckoutModal')), false);
    assert.equal(isVisible(node('billingPaymentMethodModal')), false);
  } finally {
    dom.cleanup();
  }
});

test('Plano pago mostra cotas, ações da Stripe e devolve cada gesto por uma ação', () => {
  const dom = preactDom();
  try {
    const { calls, actions } = actionsSpy();
    render(h(BillingScreen, { state: state({ data: paidPro }), actions }), dom.container);
    const node = (id: string) => dom.document.getElementById(id)!;
    assert.equal(node('billingCurrentPlan').textContent, 'Plano Pro');
    assert.equal(node('billingNextLabel').textContent, 'Próxima renovação do Pro');
    assert.equal(node('billingQuotaList').querySelectorAll('dt').length, 4);
    assert.match(node('billingQuotaList').textContent!, /Ilimitado disponível/);
    assert.equal(isVisible(node('checkout-pro')), false);
    assert.equal(isVisible(node('checkout-free')), false);
    assert.equal(node('plan-pro-badge').textContent, 'Plano atual');
    (node('checkout-ultra').querySelector('button') as HTMLButtonElement).click();
    (node('billingUpdatePaymentMethod') as HTMLButtonElement).click();
    (node('billingRenewalAction') as HTMLButtonElement).click();
    (node('billingPortal') as HTMLButtonElement).click();
    const monthly = dom.document.querySelector<HTMLInputElement>('input[value="monthly"]')!;
    monthly.click();
    assert.deepEqual(calls, [
      ['checkout', 'ultra'],
      ['updatePaymentMethod'],
      ['toggleRenewal'],
      ['openPortal'],
      ['setCycle', 'monthly'],
    ]);
  } finally {
    dom.cleanup();
  }
});

test('Plano com falha de carga desabilita as contratações e o portal', () => {
  const dom = preactDom();
  try {
    render(
      h(BillingScreen, {
        state: state({ data: paidPro, failed: true }),
        actions: actionsSpy().actions,
      }),
      dom.container,
    );
    const node = (id: string) => dom.document.getElementById(id)!;
    assert.match(node('billingAvailability').textContent!, /Não foi possível atualizar o plano/);
    assert.equal((node('billingPortal') as HTMLButtonElement).disabled, true);
    assert.equal(node('checkout-ultra').querySelector('button')!.disabled, true);
  } finally {
    dom.cleanup();
  }
});

test('Próxima cobrança segue a prioridade dos estados da Stripe', () => {
  assert.equal(nextCharge({ ...paidPro, canceling_change: true }).label, 'Renovação desativada');
  assert.equal(
    nextCharge({ ...paidPro, status: 'past_due' } as BillingSummary).label,
    'Pagamento pendente',
  );
  assert.equal(
    nextCharge({
      ...paidPro,
      pending: {
        plan: 'ultra',
        cycle: 'yearly',
        effective_at: paidPro.ends_at!,
        status: 'applied',
      },
    }).label,
    'Troca agendada para o Ultra',
  );
  assert.equal(nextCharge({ ...paidPro, plan: 'free', has_subscription: false }).label, '');
});
