import { h } from 'preact';
import { mountScreen } from '../components';
import { businessCreationPath } from '../../shared/dashboard-navigation';
import { dashboardContext } from '../core/context';
import { showToast } from '../core/feedback';
import { availableWorkspaces, billingWorkspaceSlug } from '../core/state';
import { dashboardMounts } from '../dashboard/mounts';
import {
  acceptPlanOffer,
  openBillingPortal,
  removeCard,
  setMainCard,
  toggleBillingRenewal,
  undoPlanChange,
} from './billing-actions';
import { type BillingSummary, billingRoutes } from '../../billing/billing-contract';
import { callBilling } from './billing-api';
import { BillingScreen } from './billing-screen';
import type {
  BillingErrorLike,
  BillingScreenActions,
  Cycle,
  PaymentsView,
  PlanCard,
} from './billing-types';
import { confirmStripeSessionOnServer, openPazoCheckout } from './checkout';
import { openPaymentMethodModal } from './payment-method';

let cards: PlanCard[] | undefined;
let loadFailed = false;
let payments: PaymentsView = { status: 'none' };
let paymentsRevision = 0;
let plansOpener: HTMLButtonElement | null = null;
let plansOpen = false;
let planPriceFrame: number | undefined;
let prices: Record<string, number> = {};
export let latestBillingData: BillingSummary | null = null;
export let planCycle: Cycle = 'yearly';
/** Abertura do portal da Stripe em curso: o botão fica desabilitado até o redirecionamento. */
export const portal = { opening: false };

const actions: BillingScreenActions = {
  createBusiness: () => window.location.assign(businessCreationPath(dashboardContext?.userSlug)),
  reload: () => void loadBilling(),
  openPlans: (opener) => {
    plansOpener = opener;
    plansOpen = true;
    // A janela abre na frequência que a pessoa já paga, para comparar igual com igual.
    planCycle = latestBillingData?.billing_cycle ?? planCycle;
    prices = {};
    renderBilling();
  },
  closePlans,
  setCycle: (cycle) => setPlanCycle(cycle),
  checkout: (tier, opener) => {
    // O pagamento abre no lugar da janela de planos e devolve o foco ao botão que a abriu.
    const origin = plansOpen ? plansOpener : opener;
    closePlans();
    void openPazoCheckout(tier, origin);
  },
  addCard: (opener) => void openPaymentMethodModal(opener),
  setMainCard: (method) => void setMainCard(method),
  removeCard: (method) => void removeCard(method),
  reloadPayments: () => void loadBillingPayments(),
  toggleRenewal: () => void toggleBillingRenewal(),
  openPortal: () => void openBillingPortal(),
  undoPlanChange: (button) => void undoPlanChange(button),
  acceptOffer: (button) => void acceptPlanOffer(button),
};

function closePlans() {
  if (!plansOpen) return;
  plansOpen = false;
  renderBilling();
}

/** Desenha a aba Plano a partir do estado atual. A moldura `#billingRoot` vem do servidor. */
export function renderBilling() {
  const root = dashboardMounts.billingRoot;
  if (!root) return;
  cards ??= JSON.parse(root.dataset.offers || '[]') as PlanCard[];
  mountScreen(
    root,
    h(BillingScreen, {
      state: {
        cards,
        prices,
        cycle: planCycle,
        data: latestBillingData,
        payments,
        plansOpen,
        canManage: billingWorkspaceSlug() !== null,
        needsBusiness: availableWorkspaces.value !== null && billingWorkspaceSlug() === null,
        manyBusinesses:
          (availableWorkspaces.value ?? []).filter((business) => business.is_owner).length > 1,
        failed: loadFailed,
        openingPortal: portal.opening,
      },
      actions,
    }),
  );
}

/** Cartões e faturas vêm da Stripe: carregam à parte para não segurar o plano e o uso. */
export async function loadBillingPayments({ signal }: { signal?: AbortSignal } = {}) {
  const revision = ++paymentsRevision;
  if (!latestBillingData?.can_manage_payment_method) {
    payments = { status: 'none' };
    renderBilling();
    return;
  }
  if (payments.status !== 'ready') {
    payments = { status: 'loading' };
    renderBilling();
  }
  let loaded: PaymentsView;
  try {
    loaded = { status: 'ready', data: await callBilling(billingRoutes.payments, { signal }) };
  } catch {
    loaded = { status: 'failed' };
  }
  if (signal?.aborted || revision !== paymentsRevision) return;
  payments = loaded;
  renderBilling();
}

/** Tira um parâmetro da barra de endereço sem recarregar a página. */
function takeSearchParams(...names: string[]) {
  if (typeof location === 'undefined' || !location.search) return null;
  const search = new URLSearchParams(location.search);
  const values = names.map((name) => search.get(name));
  if (values[0] === null) return null;
  for (const name of names) search.delete(name);
  const query = search.toString();
  history.replaceState(null, '', location.pathname + (query ? '?' + query : ''));
  return values;
}

export async function loadBilling({ signal }: { signal?: AbortSignal } = {}) {
  // Sem negócio ainda não há o que cobrar: a tela mostra os planos e o próximo passo.
  if (availableWorkspaces.value !== null && billingWorkspaceSlug() === null) {
    latestBillingData = null;
    payments = { status: 'none' };
    loadFailed = false;
    renderBilling();
    return;
  }
  try {
    const returning = takeSearchParams('checkout_session_id');
    if (returning?.[0]?.startsWith('cs_')) {
      try {
        const confirmed = await confirmStripeSessionOnServer(returning[0]);
        if (confirmed?.confirmed) showToast('Pagamento confirmado! Plano atualizado.');
      } catch {
        showToast('Estamos conferindo a confirmação do pagamento.', 'amber');
      }
    }

    const data = await callBilling(billingRoutes.summary, { signal });
    if (signal?.aborted) return;
    latestBillingData = data;
    loadFailed = false;
    renderBilling();
    void loadBillingPayments({ signal });

    const requested = takeSearchParams('checkout_plan', 'checkout_cycle');
    if (requested?.[0]) {
      const cycle = requested[1];
      if (cycle === 'monthly' || cycle === 'yearly') setPlanCycle(cycle);
      void openPazoCheckout(requested[0]);
    }
  } catch (err: unknown) {
    if (signal?.aborted || (err as BillingErrorLike | null)?.name === 'AbortError') return;
    loadFailed = true;
    renderBilling();
  }
}

/** Troca o ciclo exibido, animando os preços de um valor ao outro. */
export function setPlanCycle(cycle: Cycle) {
  if (cycle === planCycle) return;
  const from = planCycle;
  planCycle = cycle;
  if (planPriceFrame !== undefined && typeof cancelAnimationFrame === 'function')
    cancelAnimationFrame(planPriceFrame);
  const ranges = (cards ?? []).map((card) => ({
    tier: card.tier,
    start: prices[card.tier] ?? card[from],
    end: card[cycle],
  }));
  const display = (progress: number) => {
    const eased = 1 - (1 - progress) ** 2;
    prices = Object.fromEntries(
      ranges.map(({ tier, start, end }) => [
        tier,
        progress === 1 ? end : Math.round(start + (end - start) * eased),
      ]),
    );
    renderBilling();
  };
  if (
    typeof requestAnimationFrame !== 'function' ||
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  ) {
    display(1);
    return;
  }
  display(0);
  let startedAt: number | undefined;
  function animate(now: number) {
    startedAt ??= now;
    const progress = Math.min((now - startedAt) / 320, 1);
    display(progress);
    if (progress < 1) planPriceFrame = requestAnimationFrame(animate);
  }
  planPriceFrame = requestAnimationFrame(animate);
}
