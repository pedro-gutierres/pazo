import type { StripeJsInstance, StripeElementsInstance, StripeElementHandle } from '../globals';
import { billingPost } from './api';
import { loadStripeJs, stripeAppearance } from './stripe-elements';
import { errorMessage } from '../dom';
import { loadBilling } from './overview';

export let paymentMethodBusy = false;
let paymentMethodOpener: HTMLElement | null = null;
let activeSetupState: {
  setupIntentId: string;
  stripe: StripeJsInstance;
  elements: StripeElementsInstance;
  paymentElement: StripeElementHandle;
} | null = null;

function destroySetupElement() {
  try {
    activeSetupState?.paymentElement?.destroy?.();
  } catch {}
  try {
    activeSetupState?.paymentElement?.unmount?.();
  } catch {}
  const container = document.getElementById('billingSetupElement');
  if (container) container.replaceChildren();
}

export function closePaymentMethodModal(restoreFocus = true) {
  destroySetupElement();
  activeSetupState = null;
  paymentMethodBusy = false;
  document.getElementById('billingPaymentMethodModal')?.classList.add('hidden');
  document.getElementById('billingSetupElementWrap')?.classList.add('hidden');
  if (restoreFocus && paymentMethodOpener?.isConnected) paymentMethodOpener.focus();
  paymentMethodOpener = null;
}

export async function openPaymentMethodModal(opener?: HTMLElement | null) {
  const modal = document.getElementById('billingPaymentMethodModal');
  const statusEl = document.getElementById('billingPaymentMethodStatus');
  const wrap = document.getElementById('billingSetupElementWrap');
  const submitBtn = document.getElementById(
    'billingPaymentMethodSubmit',
  ) as HTMLButtonElement | null;
  if (!modal || !statusEl || !wrap || !submitBtn) return;

  paymentMethodOpener = opener || (document.activeElement as unknown as HTMLElement | null);
  destroySetupElement();
  wrap.classList.add('hidden');
  submitBtn.disabled = true;
  statusEl.textContent = 'Preparando formulário seguro da Stripe...';
  modal.classList.remove('hidden');
  paymentMethodBusy = true;

  try {
    const data = await billingPost<{
      setupIntentId: string;
      clientSecret: string;
      publishableKey: string;
      environment?: string;
    }>('/api/billing/payment-method', {});
    await loadStripeJs();
    const stripe = window.Stripe?.(data.publishableKey);
    if (!stripe) throw new Error('Stripe.js indisponível.');
    const elements = stripe.elements({
      clientSecret: data.clientSecret,
      appearance: stripeAppearance(),
      locale: 'pt-BR',
    });
    const paymentElement = elements.create('payment');
    paymentElement.mount('#billingSetupElement');
    activeSetupState = { setupIntentId: data.setupIntentId, stripe, elements, paymentElement };
    wrap.classList.remove('hidden');
    statusEl.textContent =
      data.environment === 'sandbox'
        ? 'Ambiente de testes da Stripe. Informe um cartão de teste.'
        : 'Informe o novo cartão para futuras cobranças.';
    submitBtn.disabled = false;
  } catch (error: unknown) {
    statusEl.textContent = errorMessage(error, 'Não foi possível carregar o formulário.');
  } finally {
    paymentMethodBusy = false;
  }
}

export async function submitPaymentMethodModal() {
  if (paymentMethodBusy || !activeSetupState) return;
  const submitBtn = document.getElementById(
    'billingPaymentMethodSubmit',
  ) as HTMLButtonElement | null;
  const statusEl = document.getElementById('billingPaymentMethodStatus');
  if (!submitBtn || !statusEl) return;

  paymentMethodBusy = true;
  submitBtn.disabled = true;
  statusEl.textContent = 'Validando meio de pagamento...';
  try {
    const { stripe, elements, setupIntentId } = activeSetupState;
    const result = await stripe.confirmSetup({
      elements,
      redirect: 'if_required',
      confirmParams: { return_url: location.href },
    });
    if (result?.error)
      throw new Error(result.error.message || 'Não foi possível validar o cartão.');
    await billingPost('/api/billing/payment-method/confirm', {
      setup_intent_id: result?.setupIntent?.id || setupIntentId,
    });
    closePaymentMethodModal(false);
    showToast?.('Meio de pagamento atualizado.');
    await loadBilling();
  } catch (error: unknown) {
    statusEl.textContent = errorMessage(error, 'Não foi possível salvar o cartão.');
    submitBtn.disabled = false;
  } finally {
    paymentMethodBusy = false;
  }
}
