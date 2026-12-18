import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { nextCharge } from '../../src/client/billing/billing-current';
import { cardExpiry } from '../../src/client/billing/billing-payments';
import { freeMonths, planDifferences } from '../../src/client/billing/billing-plans';
import { BillingScreen } from '../../src/client/billing/billing-screen';
import type {
  BillingScreenActions,
  BillingScreenState,
} from '../../src/client/billing/billing-types';
import type {
  BillingSummary,
  PlanOffer,
  SavedPaymentMethod,
} from '../../src/billing/billing-contract';
import { PLANS } from '../../src/billing/plans';
import { preactDom } from '../helpers/preact-dom';
import { isVisible } from '../helpers/visibility';

const cards = [
  { tier: 'free', name: 'Free', yearly: 0, monthly: 0, features: ['Uma agenda'] },
  { tier: 'pro', name: 'Pro', yearly: 164.17, monthly: 197, features: ['Mais respostas'] },
  { tier: 'ultra', name: 'Ultra', yearly: 414.17, monthly: 497, features: ['Tudo'] },
];

const paidPro = {
  enabled: true,
  plan: 'pro',
  plans: PLANS,
  billing_cycle: 'monthly',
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
    grace_until: null,
    limits: { responses: 3000, transcription: null, images: 300, voice: 900 },
    used: { responses: 2500, transcription: 90, images: 300 },
    available: { responses: 500, transcription: null, images: 0, voice: 900 },
    businesses: [
      { id: 'a', name: 'Clínica Viva', used: { responses: 500, images: 300 } },
      { id: 'b', name: 'Ateliê Sol', used: { responses: 2000 } },
    ],
  },
} as unknown as BillingSummary;

const free = {
  ...paidPro,
  plan: 'free',
  billing_cycle: null,
  has_subscription: false,
  auto_renew: false,
  can_open_portal: false,
  can_manage_payment_method: false,
  can_select_free: true,
  ends_at: null,
  usage: {
    ...paidPro.usage,
    limits: PLANS.free,
    used: {},
    available: { responses: 50, transcription: 300, images: 15, voice: 0 },
    businesses: [],
  },
} as unknown as BillingSummary;

const visa: SavedPaymentMethod = {
  id: 'pm_a',
  kind: 'card',
  brand: 'visa',
  last4: '4242',
  exp_month: 8,
  exp_year: 2027,
  main: true,
  removable: false,
};

function screen(patch: Partial<BillingScreenState> = {}) {
  const dom = preactDom();
  const calls: unknown[][] = [];
  const actions = new Proxy({} as BillingScreenActions, {
    get:
      (_, name) =>
      (...args: unknown[]) =>
        calls.push([name, ...args.filter((arg) => typeof arg === 'string')]),
  });
  const state: BillingScreenState = {
    cards,
    prices: {},
    cycle: 'yearly',
    data: null,
    payments: { status: 'none' },
    plansOpen: false,
    canManage: true,
    needsBusiness: false,
    manyBusinesses: false,
    failed: false,
    openingPortal: false,
    ...patch,
  };
  render(h(BillingScreen, { state, actions }), dom.container);
  const node = (id: string) => dom.document.getElementById(id) as HTMLButtonElement | null;
  const quota = (metric: string) =>
    dom.document.querySelector<HTMLElement>(`[data-quota="${metric}"]`)!;
  return { dom, calls, node, quota };
}

test('Plano sem negócio mostra os planos e leva à criação, sem inventar um plano atual', () => {
  const { dom, calls, node } = screen({ needsBusiness: true, canManage: false });
  try {
    assert.match(node('billingNeedsBusiness')!.textContent!, /crie um negócio primeiro/);
    assert.equal(node('billingCurrentPlan'), null);
    assert.equal(node('checkout-pro')!.disabled, true);
    node('billingNeedsBusiness')!.querySelector('button')!.click();
    assert.deepEqual(calls, [['createBusiness']]);
  } finally {
    dom.cleanup();
  }
});

test('Plano antes da carga só avisa que está abrindo, e na falha oferece tentar de novo', () => {
  const loading = screen();
  try {
    assert.ok(loading.node('billingLoading'));
    assert.equal(loading.node('planOffers'), null);
    assert.equal(isVisible(loading.node('billingCheckoutModal')!), false);
  } finally {
    loading.dom.cleanup();
  }
  const failed = screen({ failed: true });
  try {
    assert.equal(failed.node('billingLoading'), null);
    failed.node('billingFailed')!.querySelector('button')!.click();
    assert.deepEqual(failed.calls, [['reload']]);
  } finally {
    failed.dom.cleanup();
  }
});

test('Free escolhe o plano na própria página, com pagamento e faturas ainda vazios', () => {
  const { dom, calls, node, quota } = screen({ data: free });
  try {
    assert.equal(node('billingCurrentPlan')!.textContent, 'Plano Free');
    assert.equal(node('billingCurrentPrice')!.textContent, 'Sem cobrança');
    assert.equal(node('billingChangePlan'), null);
    assert.match(node('billingCards')!.textContent!, /quando você escolher um plano pago/);
    assert.match(node('billingInvoices')!.textContent!, /Nenhuma fatura ainda/);
    assert.equal(node('billingAddCard'), null);
    assert.equal(node('billingPortal'), null);
    assert.equal(node('checkout-free'), null);
    node('checkout-ultra')!.click();
    assert.deepEqual(calls, [['checkout', 'ultra']]);
    assert.match(quota('voice').textContent!, /Só nos planos pagos/);
    assert.equal(quota('voice').querySelector('button'), null);
    assert.doesNotMatch(dom.container.textContent!, /O que sobrar/);
  } finally {
    dom.cleanup();
  }
});

test('Cada cota diz quanto resta, e só abre quando há gasto a dividir entre negócios', async () => {
  const { dom, quota } = screen({ data: paidPro });
  try {
    assert.match(quota('responses').textContent!, /Perto do fim · Restam 500/);
    assert.match(quota('images').textContent!, /Acabou/);
    assert.match(quota('transcription').textContent!, /Sem limite/);
    assert.match(quota('voice').textContent!, /Restam 15 min/);

    const toggle = quota('responses').querySelector('button')!;
    const detail = dom.document.getElementById('quota-responses-detail')!;
    assert.equal(detail.hidden, true);
    toggle.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(detail.hidden, false);
    assert.match(detail.textContent!, /^Ateliê Sol2\.000Clínica Viva500/);
    // Com um negócio só, a divisão repetiria o total.
    assert.equal(quota('images').querySelector('button'), null);
    assert.equal(quota('voice').querySelector('button'), null);
  } finally {
    dom.cleanup();
  }
});

test('Com vários negócios, a cota mostra até quando só um deles gastou', () => {
  const { dom, quota } = screen({ data: paidPro, manyBusinesses: true });
  try {
    assert.match(quota('images').querySelector('ul')!.textContent!, /Clínica Viva300/);
    assert.equal(quota('voice').querySelector('button'), null);
  } finally {
    dom.cleanup();
  }
});

test('Plano pago mostra preço, próxima cobrança, cartões e faturas', () => {
  const extra = { ...visa, id: 'pm_b', last4: '1111', main: false, removable: true };
  const { dom, calls, node } = screen({
    data: paidPro,
    payments: {
      status: 'ready',
      data: {
        methods: [visa, extra],
        invoices: [
          {
            id: 'in_1',
            created_at: '2026-12-12T12:00:00Z',
            amount: 19700,
            status: 'open',
            url: 'https://invoice.stripe.com/i/abc',
          },
        ],
      },
    },
  });
  try {
    const text = (id: string) => node(id)!.textContent!.replace(/\s/g, ' ');
    assert.equal(text('billingCurrentPrice'), 'R$ 197 por mês');
    assert.match(text('billingNextDetails'), /^R\$ 197 em 2 de dezembro/);
    assert.equal(node('planOffers'), null);
    // O principal paga a renovação: não há o que escolher no menu dele.
    assert.equal(node('payment-method-pm_a'), null);
    const invoice = dom.document.querySelector<HTMLAnchorElement>('[data-invoice] a')!;
    assert.equal(invoice.target, '_blank');
    assert.match(text('billingInvoices'), /Em aberto/);

    for (const item of node('payment-method-pm_b')!.querySelectorAll('button')) item.click();
    node('billingAddCard')!.click();
    node('billingPortal')!.click();
    node('billingPlanMenu')!.querySelector('button')!.click();
    node('billingChangePlan')!.click();
    assert.deepEqual(
      calls.map(([name]) => name),
      ['setMainCard', 'removeCard', 'addCard', 'openPortal', 'toggleRenewal', 'openPlans'],
    );
  } finally {
    dom.cleanup();
  }
});

test('Com pagamento pendente, o caminho é trocar o cartão, e não mudar de plano', () => {
  const { dom, calls, node } = screen({ data: { ...paidPro, status: 'past_due' } });
  try {
    assert.equal(node('billingChangePlan'), null);
    node('billingReplaceCard')!.click();
    assert.deepEqual(calls, [['addCard']]);
  } finally {
    dom.cleanup();
  }
});

test('Mudar de plano compara com o atual e avisa quando a troca vale', () => {
  const { dom, calls, node } = screen({ data: paidPro, plansOpen: true, cycle: 'monthly' });
  try {
    const dialog = node('billingPlansDialog')!;
    assert.match(dialog.textContent!, /próxima cobrança, em 2 de dezembro/);
    assert.equal(node('plan-pro-badge')!.textContent, 'Plano atual');
    assert.equal(node('checkout-pro'), null);
    assert.match(dialog.textContent!, /Para voltar ao Free, desative a renovação/);
    assert.match(
      dom.document.querySelector('[data-plan="ultra"]')!.textContent!,
      /\+7\.00010\.000/,
    );
    dom.document.querySelector<HTMLInputElement>('input[value="yearly"]')!.click();
    node('checkout-ultra')!.click();
    assert.deepEqual(calls, [
      ['setCycle', 'yearly'],
      ['checkout', 'ultra'],
    ]);
  } finally {
    dom.cleanup();
  }
});

test('Comparação, meses grátis e validade do cartão fazem a conta certa', () => {
  const offer = (tier: 'free' | 'pro') => PLANS[tier] as unknown as PlanOffer;
  const down = planDifferences(offer('free'), offer('pro'));
  assert.deepEqual(
    down.find((item) => item.name === 'Áudios enviados'),
    {
      name: 'Áudios enviados',
      value: 'Não tem',
      change: '−15 min',
      better: false,
    },
  );
  assert.ok(planDifferences(offer('pro'), null).every((item) => item.change === ''));
  const unlimited = { ...offer('pro'), responses: null };
  assert.deepEqual(
    planDifferences(unlimited, offer('pro'))
      .filter((item) => item.change)
      .map(({ name, change, better }) => [name, change, better]),
    [['Respostas com IA', 'mais', true]],
  );
  assert.equal(freeMonths(cards), 2);
  assert.equal(freeMonths([{ ...cards[1]!, yearly: 197 }, cards[2]!]), 0);
  assert.equal(cardExpiry(visa, new Date(2027, 7, 31, 23))?.expired, false);
  assert.equal(cardExpiry(visa, new Date(2027, 8, 1))?.text, 'Venceu em 08/27');
});

test('Próxima cobrança segue a prioridade dos estados da Stripe', () => {
  assert.equal(nextCharge({ ...paidPro, canceling_change: true }).label, 'Renovação desativada');
  const late = nextCharge({ ...paidPro, status: 'past_due' });
  assert.deepEqual([late.label, late.urgent], ['Pagamento pendente', true]);
  assert.equal(
    nextCharge({
      ...paidPro,
      pending: {
        plan: 'ultra',
        name: 'Ultra',
        cycle: 'yearly',
        effective_at: paidPro.ends_at!,
        status: 'applied',
        amount: null,
      },
    }).label,
    'Troca para o Ultra',
  );
  assert.equal(nextCharge(free).label, '');
});
