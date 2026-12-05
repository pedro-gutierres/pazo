import { apiFetch } from '../core/fetch';
import type { BillingPreviewData, BillingErrorLike, BillingPayload } from './billing-types';
import type { StripeCheckoutSdk, StripeElementHandle } from '../globals';
import { latestBillingData, loadBilling, planCycle } from './billing-overview';
import { checkoutDialog, emptyCheckout } from './dialog-state';
import { showToast } from '../core/feedback';
import { billingPost } from './billing-api';
import { planMoney, planDate } from './format';
import { loadStripeJs, stripeAppearance } from './stripe-elements';
import { errorMessage } from '../ui/dom';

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
  const response = await apiFetch('/api/billing/confirm', {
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
}

export function closeBillingCheckoutModal(restoreFocus = true) {
  destroyCheckoutElement();
  activeCheckoutState = null;
  checkoutBusy = false;
  checkoutDialog.value = { ...emptyCheckout };
  if (restoreFocus && checkoutOpener?.isConnected) checkoutOpener.focus();
  checkoutOpener = null;
}

export async function openPazoCheckout(plan: string, opener?: HTMLElement | null) {
  checkoutOpener = opener || (document.activeElement as unknown as HTMLElement | null);
  destroyCheckoutElement();
  const cycle = planCycle;
  const planMeta = latestBillingData?.plans?.[plan];
  const planName = planMeta?.name || (plan === 'pro' ? 'Pro' : plan === 'ultra' ? 'Ultra' : 'Free');

  const checkout: NonNullable<typeof activeCheckoutState> = { plan, cycle };
  activeCheckoutState = checkout;
  checkoutDialog.value = {
    ...emptyCheckout,
    open: true,
    title: 'Plano ' + planName,
    cycleLabel: plan === 'free' ? 'Gratuito' : cycle === 'yearly' ? 'Anual' : 'Mensal',
    status: 'Preparando pagamento seguro...',
  };
  if (plan === 'free') {
    checkoutDialog.value = {
      ...checkoutDialog.value,
      summary: 'Grátis. Sem cobrança.',
      effective: 'Ativação imediata do plano Free com renovação mensal de cotas.',
      status: '',
      canSubmit: true,
      submitLabel: 'Confirmar plano Free',
    };
    checkoutBusy = false;
    return;
  }
  checkoutBusy = true;
  try {
    const conditions = await billingPost<BillingPreviewData>('/api/billing/preview', {
      plan,
      cycle,
    });
    if (activeCheckoutState !== checkout) return;
    checkout.preview = conditions;
    checkoutDialog.value = {
      ...checkoutDialog.value,
      summary:
        conditions.cycle === 'yearly'
          ? `${planMoney(conditions.amount)} por ano (${planMoney(conditions.amount / 12)}/mês)`
          : `${planMoney(conditions.amount)} por mês`,
      effective: conditions.scheduled
        ? `Seu plano atual permanece até ${planDate(conditions.effective_at ?? '')}. Próxima cobrança prevista: ${planMoney(conditions.next_amount ?? 0)} nessa data.`
        : 'O plano começa após a confirmação do pagamento e renova automaticamente até o cancelamento.',
    };
    if (conditions.scheduled) {
      checkoutDialog.value = {
        ...checkoutDialog.value,
        submitLabel: 'Agendar troca de plano',
        canSubmit: true,
        status: 'Confira os detalhes e confirme o agendamento para o próximo ciclo.',
      };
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
    if (activeCheckoutState !== checkout) return;
    activeCheckoutState.sessionId = session.sessionId;

    await loadStripeJs();
    const stripe = window.Stripe?.(session.publishableKey);
    if (!stripe) throw new Error('Stripe.js indisponível.');
    const sdk = await stripe.initCheckoutElementsSdk({
      clientSecret: session.clientSecret,
      elementsOptions: { appearance: stripeAppearance() },
    });
    if (activeCheckoutState !== checkout) return;
    const paymentElement = sdk.createPaymentElement();
    paymentElement.mount('#billingPaymentElement');
    activeCheckoutState.sdk = sdk;
    activeCheckoutState.paymentElement = paymentElement;
    checkoutDialog.value = {
      ...checkoutDialog.value,
      showElement: true,
      canSubmit: true,
      status:
        session.environment === 'sandbox'
          ? 'Ambiente de testes da Stripe. Nenhuma cobrança real.'
          : 'Informe os dados de pagamento para liberar seu plano na hora.',
    };
  } catch (error: unknown) {
    if (activeCheckoutState !== checkout) return;
    if ((error as BillingErrorLike | null)?.code === 'PAYMENT_PENDING') {
      updateStatus('Pagamento já em processamento. Aguardando confirmação...');
      void pollLocalConfirmation(plan, cycle);
      return;
    }
    updateStatus(errorMessage(error, 'Não foi possível preparar o pagamento.'));
  } finally {
    if (activeCheckoutState === checkout) checkoutBusy = false;
  }
}

async function pollLocalConfirmation(plan: string, cycle: string, sessionId?: string) {
  const checkout = activeCheckoutState;
  for (let attempt = 0; attempt < 15; attempt++) {
    if (activeCheckoutState !== checkout) return;
    try {
      if (sessionId) {
        const confirmed = await confirmStripeSessionOnServer(sessionId);
        if (activeCheckoutState !== checkout) return;
        if (confirmed?.confirmed) {
          closeBillingCheckoutModal(false);
          showToast('Plano confirmado e ativo!');
          await loadBilling();
          return;
        }
      }
      const res = await apiFetch('/api/billing', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as BillingPayload;
        if (activeCheckoutState !== checkout) return;
        if (
          data.plan === plan &&
          data.ends_at &&
          (!data.billing_cycle || data.billing_cycle === cycle)
        ) {
          closeBillingCheckoutModal(false);
          showToast('Plano confirmado e ativo!');
          await loadBilling();
          return;
        }
      }
    } catch {
      /* Retry on transient network failure. */
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  if (activeCheckoutState === checkout)
    updateStatus('O pagamento está em confirmação. Você pode acompanhar o status na página Plano.');
}

export async function submitBillingCheckout() {
  if (checkoutBusy || !activeCheckoutState || !checkoutDialog.value.canSubmit) return;
  const checkout = activeCheckoutState;
  checkoutBusy = true;
  checkoutDialog.value = { ...checkoutDialog.value, canSubmit: false };
  const { plan, cycle, preview, sdk, sessionId } = activeCheckoutState;

  try {
    if (plan === 'free') {
      await billingPost('/api/billing/free', {});
      if (activeCheckoutState === checkout) closeBillingCheckoutModal(false);
      showToast('Plano Free selecionado.');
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
      if (activeCheckoutState === checkout) closeBillingCheckoutModal(false);
      showToast(
        result.effective_at
          ? 'Troca agendada para ' + planDate(result.effective_at) + '.'
          : 'Troca agendada.',
      );
      await loadBilling();
      return;
    }
    if (!sdk || !sessionId) throw new Error('Sessão de pagamento não inicializada.');
    updateStatus('Processando pagamento...');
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
    if (activeCheckoutState === checkout) updateStatus('Verificando confirmação na Stripe...');
    const confirmed = await confirmStripeSessionOnServer(sessionId);
    if (confirmed?.confirmed) {
      if (activeCheckoutState === checkout) closeBillingCheckoutModal(false);
      showToast('Pagamento confirmado! Plano liberado.');
      await loadBilling();
      return;
    }
    if (activeCheckoutState !== checkout) return;
    updateStatus('Aguardando confirmação final do pagamento...');
    await pollLocalConfirmation(plan, cycle, sessionId);
  } catch (error: unknown) {
    if (activeCheckoutState === checkout)
      checkoutDialog.value = {
        ...checkoutDialog.value,
        canSubmit: true,
        status: errorMessage(error, 'Não foi possível concluir o pagamento.'),
      };
  } finally {
    if (activeCheckoutState === checkout) checkoutBusy = false;
  }
}

function updateStatus(status: string) {
  checkoutDialog.value = { ...checkoutDialog.value, status };
}
