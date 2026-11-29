import type { BillingPreviewData, BillingErrorLike, BillingPayload } from './types';
import type { StripeCheckoutSdk, StripeElementHandle } from '../globals';
import { latestBillingData, loadBilling } from './overview';
import { billingPost } from './api';
import { planMoney, planDate } from './format';
import { loadStripeJs, stripeAppearance } from './stripe-elements';
import { errorMessage } from '../dom';

let checkoutBusy = false;
let checkoutOpener: HTMLElement | null = null;
let activeCheckoutState: {
  plan: string;
  cycle: string;
  preview?: BillingPreviewData;
  sessionId?: string;
  sdk?: StripeCheckoutSdk;
  paymentElement?: StripeElementHandle;
} | null = null;

export async function confirmStripeSessionOnServer(sessionId: string) {
  const response = await fetch('/api/billing/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session_id: sessionId }),
  });
  const result = (await response.json()) as { confirmed?: boolean; error?: string };
  if (!response.ok) throw new Error(result.error || 'Não foi possível confirmar o pagamento.');
  return result;
}

function destroyCheckoutElement() {
  try {
    activeCheckoutState?.paymentElement?.destroy?.();
  } catch {}
  try {
    activeCheckoutState?.paymentElement?.unmount?.();
  } catch {}
  const container = document.getElementById('billingPaymentElement');
  if (container) container.replaceChildren();
}

export function closeBillingCheckoutModal(restoreFocus = true) {
  destroyCheckoutElement();
  activeCheckoutState = null;
  checkoutBusy = false;
  document.getElementById('billingCheckoutModal')?.classList.add('hidden');
  document.getElementById('billingPaymentElementWrap')?.classList.add('hidden');
  document.getElementById('billingCheckoutSummaryBox')?.classList.add('hidden');
  if (restoreFocus && checkoutOpener?.isConnected) checkoutOpener.focus();
  checkoutOpener = null;
}

export async function openPazoCheckout(plan: string, opener?: HTMLElement | null) {
  const modal = document.getElementById('billingCheckoutModal');
  const titleEl = document.getElementById('billingCheckoutTitle');
  const cycleBadge = document.getElementById('billingCheckoutCycleBadge');
  const summaryBox = document.getElementById('billingCheckoutSummaryBox');
  const summaryEl = document.getElementById('billingCheckoutSummary');
  const effectiveEl = document.getElementById('billingCheckoutEffective');
  const statusEl = document.getElementById('billingCheckoutStatus');
  const paymentWrap = document.getElementById('billingPaymentElementWrap');
  const submitBtn = document.getElementById('billingCheckoutSubmit') as HTMLButtonElement | null;
  if (
    !modal ||
    !titleEl ||
    !statusEl ||
    !submitBtn ||
    !summaryBox ||
    !summaryEl ||
    !effectiveEl ||
    !paymentWrap
  )
    return;

  checkoutOpener = opener || (document.activeElement as unknown as HTMLElement | null);
  destroyCheckoutElement();
  const cycle = document.getElementById('planOffers')?.dataset.cycle || 'yearly';
  const planMeta = latestBillingData?.plans?.[plan];
  const planName = planMeta?.name || (plan === 'pro' ? 'Pro' : plan === 'ultra' ? 'Ultra' : 'Free');

  titleEl.textContent = 'Plano ' + planName;
  if (cycleBadge) {
    cycleBadge.textContent = plan === 'free' ? 'Gratuito' : cycle === 'yearly' ? 'Anual' : 'Mensal';
    cycleBadge.classList.remove('hidden');
  }
  summaryBox.classList.add('hidden');
  paymentWrap.classList.add('hidden');
  submitBtn.disabled = true;
  submitBtn.classList.remove('hidden');
  submitBtn.textContent = plan === 'free' ? 'Confirmar plano Free' : 'Concluir pagamento';
  statusEl.textContent =
    plan === 'free' ? 'Conferindo condições...' : 'Preparando pagamento seguro...';
  modal.classList.remove('hidden');

  activeCheckoutState = { plan, cycle };

  if (plan === 'free') {
    summaryEl.textContent = 'Grátis. Sem cobrança.';
    effectiveEl.textContent = 'Ativação imediata do plano Free com renovação mensal de cotas.';
    summaryBox.classList.remove('hidden');
    statusEl.textContent = '';
    submitBtn.disabled = false;
    return;
  }

  checkoutBusy = true;
  try {
    const conditions = await billingPost<BillingPreviewData>('/api/billing/preview', {
      plan,
      cycle,
    });
    if (
      !activeCheckoutState ||
      activeCheckoutState.plan !== plan ||
      activeCheckoutState.cycle !== cycle
    )
      return;
    activeCheckoutState.preview = conditions;

    summaryEl.textContent =
      conditions.cycle === 'yearly'
        ? `${planMoney(conditions.amount)} por ano (${planMoney(conditions.amount / 12)}/mês)`
        : `${planMoney(conditions.amount)} por mês`;
    effectiveEl.textContent = conditions.scheduled
      ? `Seu plano atual permanece até ${planDate(conditions.effective_at ?? '')}. Próxima cobrança prevista: ${planMoney(conditions.next_amount ?? 0)} nessa data.`
      : 'O plano começa após a confirmação do pagamento e renova automaticamente até o cancelamento.';
    summaryBox.classList.remove('hidden');

    if (conditions.scheduled) {
      submitBtn.textContent = 'Agendar troca de plano';
      submitBtn.disabled = false;
      statusEl.textContent = 'Confira os detalhes e confirme o agendamento para o próximo ciclo.';
      return;
    }

    const session = await billingPost<{
      sessionId: string;
      clientSecret: string;
      publishableKey: string;
      environment?: string;
    }>('/api/billing/checkout', {
      plan,
      cycle,
      ...(conditions.offer_id ? { offer_id: conditions.offer_id } : {}),
    });
    if (!activeCheckoutState || activeCheckoutState.plan !== plan) return;
    activeCheckoutState.sessionId = session.sessionId;

    await loadStripeJs();
    const stripe = window.Stripe?.(session.publishableKey);
    if (!stripe) throw new Error('Stripe.js indisponível.');
    const sdk = await stripe.initCheckoutElementsSdk({
      clientSecret: session.clientSecret,
      elementsOptions: { appearance: stripeAppearance() },
    });
    const paymentElement = sdk.createPaymentElement();
    paymentElement.mount('#billingPaymentElement');
    activeCheckoutState.sdk = sdk;
    activeCheckoutState.paymentElement = paymentElement;
    paymentWrap.classList.remove('hidden');
    statusEl.textContent =
      session.environment === 'sandbox'
        ? 'Ambiente de testes da Stripe. Nenhuma cobrança real.'
        : 'Informe os dados de pagamento para liberar seu plano na hora.';
    submitBtn.disabled = false;
  } catch (error: unknown) {
    if ((error as BillingErrorLike | null)?.code === 'PAYMENT_PENDING') {
      statusEl.textContent = 'Pagamento já em processamento. Aguardando confirmação...';
      void pollLocalConfirmation(plan, cycle);
      return;
    }
    statusEl.textContent = errorMessage(error, 'Não foi possível preparar o pagamento.');
    submitBtn.disabled = true;
  } finally {
    checkoutBusy = false;
  }
}

async function pollLocalConfirmation(plan: string, cycle: string, sessionId?: string) {
  const statusEl = document.getElementById('billingCheckoutStatus');
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      if (sessionId) {
        const confirmed = await confirmStripeSessionOnServer(sessionId);
        if (confirmed?.confirmed) {
          closeBillingCheckoutModal(false);
          showToast?.('Plano confirmado e ativo!');
          await loadBilling();
          return;
        }
      }
      const res = await fetch('/api/billing', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as BillingPayload;
        if (
          data.plan === plan &&
          data.ends_at &&
          (!data.billing_cycle || data.billing_cycle === cycle)
        ) {
          closeBillingCheckoutModal(false);
          showToast?.('Plano confirmado e ativo!');
          await loadBilling();
          return;
        }
      }
    } catch {
      /* Retry on transient network failure. */
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  if (statusEl)
    statusEl.textContent =
      'O pagamento está em confirmação. Você pode acompanhar o status na página Plano.';
}

export async function submitBillingCheckout() {
  if (checkoutBusy || !activeCheckoutState) return;
  const submitBtn = document.getElementById('billingCheckoutSubmit') as HTMLButtonElement | null;
  const statusEl = document.getElementById('billingCheckoutStatus');
  if (!submitBtn || !statusEl) return;

  checkoutBusy = true;
  submitBtn.disabled = true;
  const { plan, cycle, preview, sdk, sessionId } = activeCheckoutState;

  try {
    if (plan === 'free') {
      await billingPost('/api/billing/free', {});
      closeBillingCheckoutModal(false);
      showToast?.('Plano Free selecionado.');
      await loadBilling();
      return;
    }
    if (preview?.scheduled) {
      const result = await billingPost<{ effective_at?: string }>('/api/billing/checkout', {
        plan,
        cycle,
        ...(preview.offer_id ? { offer_id: preview.offer_id } : {}),
        fingerprint: preview.fingerprint,
      });
      closeBillingCheckoutModal(false);
      showToast?.(
        result.effective_at
          ? 'Troca agendada para ' + planDate(result.effective_at) + '.'
          : 'Troca agendada.',
      );
      await loadBilling();
      return;
    }
    if (!sdk || !sessionId) throw new Error('Sessão de pagamento não inicializada.');
    statusEl.textContent = 'Processando pagamento...';
    const loaded = await sdk.loadActions();
    if (loaded?.type === 'error' || loaded?.error || !loaded?.actions) {
      throw new Error(loaded?.error?.message || 'Não foi possível preparar a confirmação.');
    }
    const result = await loaded.actions.confirm({ redirect: 'if_required' });
    if (result?.error || result?.type === 'error') {
      throw new Error(
        result?.error?.message ||
          'Não foi possível concluir o pagamento. Confira os dados informados.',
      );
    }
    statusEl.textContent = 'Verificando confirmação na Stripe...';
    const confirmed = await confirmStripeSessionOnServer(sessionId);
    if (confirmed?.confirmed) {
      closeBillingCheckoutModal(false);
      showToast?.('Pagamento confirmado! Plano liberado.');
      await loadBilling();
      return;
    }
    statusEl.textContent = 'Aguardando confirmação final do pagamento...';
    await pollLocalConfirmation(plan, cycle, sessionId);
  } catch (error: unknown) {
    statusEl.textContent = errorMessage(error, 'Não foi possível concluir o pagamento.');
    submitBtn.disabled = false;
  } finally {
    checkoutBusy = false;
  }
}
