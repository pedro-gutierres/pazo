import { showToast } from '../core/feedback';
import { confirmAction } from '../ui/confirmation-ui';
import { errorMessage } from '../ui/dom';
import { billingFetch } from './billing-api';
import { latestBillingData, loadBilling, portal, renderBilling } from './billing-overview';
import { planDate, planMoney } from './format';

async function changeBilling(
  button: HTMLButtonElement | null,
  path: string,
  body: unknown,
  message: string,
) {
  if (button) button.disabled = true;
  try {
    const response = await billingFetch('/api/billing/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(result.error);
    showToast(message);
  } catch (error: unknown) {
    showToast(errorMessage(error, 'Não foi possível concluir a operação.'), 'rose');
  } finally {
    if (button) button.disabled = false;
    await loadBilling();
  }
}

export function undoPlanChange(button: HTMLButtonElement) {
  return changeBilling(button, 'undo-change', {}, 'Troca desfeita.');
}

export async function acceptPlanOffer(button: HTMLButtonElement) {
  const migration = latestBillingData?.migration;
  if (!migration?.target) return;
  button.disabled = true;
  try {
    const response = await billingFetch('/api/billing/preview-offer', {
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
    const confirmed = await confirmAction({
      title: 'Aceitar nova oferta?',
      message: `${migration.target.name} será cobrado por ${planMoney(quote.next_amount)} em ${planDate(quote.effective_at)}.`,
      action: 'Aceitar oferta',
      opener: button,
    });
    if (confirmed) {
      await changeBilling(
        button,
        'accept-offer',
        { id: migration.id, offer_id: migration.target.id, fingerprint: quote.fingerprint },
        'Nova oferta confirmada.',
      );
    }
  } catch (error: unknown) {
    showToast(errorMessage(error, 'Não foi possível consultar a cobrança.'), 'rose');
  } finally {
    button.disabled = false;
  }
}

export async function toggleBillingRenewal(button: HTMLButtonElement) {
  const enable = Boolean(latestBillingData?.renewal_canceled);
  if (!enable) {
    const confirmed = await confirmAction({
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

export async function openBillingPortal() {
  if (portal.opening || !latestBillingData?.can_open_portal) return;
  portal.opening = true;
  renderBilling();
  try {
    const response = await billingFetch('/api/billing/portal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const data = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !data.url)
      throw new Error(data.error || 'Não foi possível abrir o gerenciamento na Stripe.');
    window.location.assign(data.url);
  } catch (error: unknown) {
    showToast(errorMessage(error, 'Não foi possível abrir o gerenciamento na Stripe.'), 'rose');
  } finally {
    portal.opening = false;
    renderBilling();
  }
}
