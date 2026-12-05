import type { StripeJsInstance, StripeElementsInstance, StripeElementHandle } from '../globals';
import { billingPost } from './billing-api';
import { loadStripeJs, stripeAppearance } from './stripe-elements';
import { errorMessage } from '../ui/dom';
import { loadBilling } from './billing-overview';
import { showToast } from '../core/feedback';
import { paymentMethodDialog, emptyPaymentMethod } from './dialog-state';

let revision = 0;
let paymentMethodBusy = false;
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
}

export function closePaymentMethodModal(restoreFocus = true) {
  destroySetupElement();
  activeSetupState = null;
  paymentMethodBusy = false;
  revision++;
  paymentMethodDialog.value = { ...emptyPaymentMethod };
  if (restoreFocus && paymentMethodOpener?.isConnected) paymentMethodOpener.focus();
  paymentMethodOpener = null;
}

export async function openPaymentMethodModal(opener?: HTMLElement | null) {
  const request = ++revision;
  paymentMethodOpener = opener || (document.activeElement as unknown as HTMLElement | null);
  destroySetupElement();
  activeSetupState = null;
  paymentMethodDialog.value = {
    ...emptyPaymentMethod,
    open: true,
    status: 'Preparando formulário seguro da Stripe...',
  };
  paymentMethodBusy = true;

  try {
    const data = await billingPost<{
      setupIntentId: string;
      clientSecret: string;
      publishableKey: string;
      environment?: string;
    }>('/api/billing/payment-method', {});
    await loadStripeJs();
    if (request !== revision) return;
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
    paymentMethodDialog.value = {
      ...paymentMethodDialog.value,
      showElement: true,
      canSubmit: true,
      status:
        data.environment === 'sandbox'
          ? 'Ambiente de testes da Stripe. Informe um cartão de teste.'
          : 'Informe o novo cartão para futuras cobranças.',
    };
  } catch (error: unknown) {
    if (request === revision)
      paymentMethodDialog.value = {
        ...paymentMethodDialog.value,
        status: errorMessage(error, 'Não foi possível carregar o formulário.'),
      };
  } finally {
    if (request === revision) paymentMethodBusy = false;
  }
}

export async function submitPaymentMethodModal() {
  if (paymentMethodBusy || !activeSetupState) return;
  const request = revision;
  paymentMethodBusy = true;
  paymentMethodDialog.value = {
    ...paymentMethodDialog.value,
    canSubmit: false,
    status: 'Validando meio de pagamento...',
  };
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
    if (request === revision) closePaymentMethodModal(false);
    showToast('Meio de pagamento atualizado.');
    await loadBilling();
  } catch (error: unknown) {
    if (request === revision)
      paymentMethodDialog.value = {
        ...paymentMethodDialog.value,
        canSubmit: true,
        status: errorMessage(error, 'Não foi possível salvar o cartão.'),
      };
  } finally {
    if (request === revision) paymentMethodBusy = false;
  }
}
