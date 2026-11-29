import { errorMessage } from './dom';
import {
  loadBilling,
  billingMigration,
  latestBillingData,
  setPlanCycle,
  renderBillingUsage,
  renderBillingMigration,
} from './billing/overview';
import { planMoney, planDate, quotaAmount } from './billing/format';
import {
  openPazoCheckout,
  closeBillingCheckoutModal,
  submitBillingCheckout,
} from './billing/checkout';
import {
  openPaymentMethodModal,
  closePaymentMethodModal,
  submitPaymentMethodModal,
} from './billing/payment-method';

export let openingBillingPortal = false;

async function changeBilling(
  button: HTMLButtonElement | null,
  path: string,
  body: unknown,
  message: string,
) {
  if (button) button.disabled = true;
  try {
    const response = await fetch('/api/billing/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(result.error);
    showToast?.(message);
  } catch (error: unknown) {
    showToast?.(errorMessage(error, 'Não foi possível concluir a operação.'), 'rose');
  } finally {
    if (button) button.disabled = false;
    await loadBilling();
  }
}

function undoPlanChange(button: HTMLButtonElement) {
  return changeBilling(button, 'undo-change', {}, 'Troca desfeita.');
}

async function acceptPlanOffer(button: HTMLButtonElement) {
  const migration = billingMigration;
  if (!migration?.target) return;
  button.disabled = true;
  try {
    const response = await fetch('/api/billing/preview-offer', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: migration.id }),
    });
    const quote = (await response.json()) as {
      error?: string;
      next_amount: number;
      effective_at: string;
      fingerprint: string;
    };
    if (!response.ok) throw new Error(quote.error);
    if (
      await window.pazoUI?.confirmAction?.({
        title: 'Aceitar nova oferta?',
        message: `${migration.target.name} será cobrado por ${planMoney(quote.next_amount)} em ${planDate(quote.effective_at)}.`,
        action: 'Aceitar oferta',
        opener: button,
      })
    ) {
      await changeBilling(
        button,
        'accept-offer',
        { id: migration.id, offer_id: migration.target.id, fingerprint: quote.fingerprint },
        'Nova oferta confirmada.',
      );
    }
  } catch (error: unknown) {
    showToast?.(errorMessage(error, 'Não foi possível consultar a cobrança.'), 'rose');
  } finally {
    button.disabled = false;
  }
}

async function toggleBillingRenewal(button: HTMLButtonElement) {
  const enable = Boolean(latestBillingData?.renewal_canceled);
  if (!enable && window.pazoUI?.confirmAction) {
    const confirmed = await window.pazoUI.confirmAction({
      title: 'Desativar renovação automática?',
      message:
        'Seu acesso pago continua ativo até o fim do período atual e nenhuma nova cobrança será feita.',
      action: 'Desativar renovação',
      opener: button,
    });
    if (!confirmed) return;
  }
  await changeBilling(
    button,
    'renewal',
    { enabled: enable },
    enable ? 'Renovação automática reativada.' : 'Renovação automática desativada.',
  );
}

async function openBillingPortal() {
  const button = document.getElementById('billingPortal') as HTMLButtonElement | null;
  if (!button || openingBillingPortal || button.disabled) return;
  openingBillingPortal = true;
  button.disabled = true;
  try {
    const response = await fetch('/api/billing/portal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const data = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !data.url)
      throw new Error(data.error || 'Não foi possível abrir o gerenciamento na Stripe.');
    window.location.assign(data.url);
  } catch (error: unknown) {
    showToast?.(errorMessage(error, 'Não foi possível abrir o gerenciamento na Stripe.'), 'rose');
  } finally {
    openingBillingPortal = false;
    button.disabled = false;
  }
}

document.getElementById('planOffers')?.addEventListener('click', (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>('button[data-plan-action="checkout"]')
      : null;
  if (!button || button.disabled) return;
  const tier = button.closest<HTMLElement>('[data-plan]')?.dataset.plan;
  if (tier) void openPazoCheckout(tier);
});

for (const id of ['billingUpdatePaymentMethod', 'billingMigrationPayment']) {
  const btn = document.getElementById(id) as HTMLButtonElement | null;
  btn?.addEventListener('click', () => {
    void openPaymentMethodModal(btn);
  });
}
const billingRenewalBtn = document.getElementById(
  'billingRenewalAction',
) as HTMLButtonElement | null;
billingRenewalBtn?.addEventListener('click', () => {
  void toggleBillingRenewal(billingRenewalBtn);
});
document.getElementById('billingPortal')?.addEventListener('click', () => {
  void openBillingPortal();
});
const billingUndoBtn = document.getElementById('billingUndoPlanChange') as HTMLButtonElement | null;
billingUndoBtn?.addEventListener('click', () => {
  void undoPlanChange(billingUndoBtn);
});
const billingAcceptBtn = document.getElementById(
  'billingMigrationAccept',
) as HTMLButtonElement | null;
billingAcceptBtn?.addEventListener('click', () => {
  void acceptPlanOffer(billingAcceptBtn);
});
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="planCycle"]')) {
  radio.addEventListener('change', () => {
    setPlanCycle(radio.value);
  });
}

const billingCheckoutModalEl = document.getElementById('billingCheckoutModal');
billingCheckoutModalEl?.addEventListener('click', (event) => {
  if (
    event.target === billingCheckoutModalEl ||
    (event.target instanceof Element && event.target.closest('[data-billing-close="checkout"]'))
  ) {
    closeBillingCheckoutModal();
  }
});
document.getElementById('billingCheckoutSubmit')?.addEventListener('click', () => {
  void submitBillingCheckout();
});

const billingPaymentMethodModalEl = document.getElementById('billingPaymentMethodModal');
billingPaymentMethodModalEl?.addEventListener('click', (event) => {
  if (
    event.target === billingPaymentMethodModalEl ||
    (event.target instanceof Element &&
      event.target.closest('[data-billing-close="payment-method"]'))
  ) {
    closePaymentMethodModal();
  }
});
document.getElementById('billingPaymentMethodSubmit')?.addEventListener('click', () => {
  void submitPaymentMethodModal();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!document.getElementById('billingCheckoutModal')?.classList.contains('hidden'))
    closeBillingCheckoutModal();
  if (!document.getElementById('billingPaymentMethodModal')?.classList.contains('hidden'))
    closePaymentMethodModal();
});

window.addEventListener('pageshow', (event) => {
  if (event.persisted && document.body.dataset.view === 'plan') void loadBilling();
});

Object.assign(window, {
  get openingBillingPortal() {
    return openingBillingPortal;
  },
  set openingBillingPortal(v) {
    openingBillingPortal = v;
  },
  quotaAmount,
  renderBillingUsage,
  renderBillingMigration,
  changeBilling,
  undoPlanChange,
  acceptPlanOffer,
  loadBilling,
  setPlanCycle,
  openPazoCheckout,
  closeBillingCheckoutModal,
  submitBillingCheckout,
  openPaymentMethodModal,
  closePaymentMethodModal,
  submitPaymentMethodModal,
  toggleBillingRenewal,
  openBillingPortal,
});
