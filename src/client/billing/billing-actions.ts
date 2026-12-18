import { showToast } from '../core/feedback';
import { confirmAction } from '../ui/confirmation-ui';
import { errorMessage } from '../ui/dom';
import { billingRoutes, type SavedPaymentMethod } from '../../billing/billing-contract';
import { callBilling } from './billing-api';
import {
  latestBillingData,
  loadBilling,
  loadBillingPayments,
  portal,
  renderBilling,
} from './billing-overview';
import { methodName } from './billing-payments';
import { planDate, planMoney } from './format';

async function changeBilling(
  button: HTMLButtonElement | null,
  change: () => Promise<unknown>,
  message: string,
) {
  if (button) button.disabled = true;
  try {
    await change();
    showToast(message);
  } catch (error: unknown) {
    showToast(errorMessage(error, 'Não foi possível concluir a operação.'), 'rose');
  } finally {
    if (button) button.disabled = false;
    await loadBilling();
  }
}

export function undoPlanChange(button: HTMLButtonElement) {
  return changeBilling(
    button,
    () => callBilling(billingRoutes.undoChange, { body: {} }),
    'Troca desfeita.',
  );
}

export async function acceptPlanOffer(button: HTMLButtonElement) {
  const migration = latestBillingData?.migration;
  const target = migration?.target;
  if (!migration || !target) return;
  button.disabled = true;
  try {
    const quote = await callBilling(billingRoutes.previewOffer, {
      body: { id: migration.id },
      fallbackError: 'Não foi possível consultar a cobrança.',
    });
    const confirmed = await confirmAction({
      title: 'Aceitar nova oferta?',
      message: `${target.name} será cobrado por ${planMoney(quote.next_amount ?? 0)} em ${planDate(quote.effective_at ?? '')}.`,
      action: 'Aceitar oferta',
      opener: button,
    });
    if (confirmed) {
      await changeBilling(
        button,
        () =>
          callBilling(billingRoutes.acceptOffer, {
            body: { id: migration.id, offer_id: target.id, fingerprint: quote.fingerprint },
          }),
        'Nova oferta confirmada.',
      );
    }
  } catch (error: unknown) {
    showToast(errorMessage(error, 'Não foi possível consultar a cobrança.'), 'rose');
  } finally {
    button.disabled = false;
  }
}

export async function toggleBillingRenewal(button: HTMLButtonElement | null = null) {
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
    () => callBilling(billingRoutes.setRenewal, { body: { enabled: enable } }),
    enable ? 'Renovação automática reativada.' : 'Renovação automática desativada.',
  );
}

async function changeSavedCard(change: () => Promise<unknown>, message: string) {
  try {
    await change();
    showToast(message);
  } catch (error: unknown) {
    showToast(errorMessage(error, 'Não foi possível mudar seus cartões.'), 'rose');
  } finally {
    await loadBillingPayments();
  }
}

export function setMainCard(method: SavedPaymentMethod) {
  return changeSavedCard(
    () => callBilling(billingRoutes.setMainPaymentMethod, { body: { id: method.id } }),
    'Pronto. As próximas cobranças vão nesse cartão.',
  );
}

export async function removeCard(method: SavedPaymentMethod) {
  const confirmed = await confirmAction({
    title: `Remover ${methodName(method)}?`,
    action: 'Remover',
    danger: true,
  });
  if (!confirmed) return;
  await changeSavedCard(
    () => callBilling(billingRoutes.removePaymentMethod, { body: { id: method.id } }),
    'Cartão removido.',
  );
}

export async function openBillingPortal() {
  if (portal.opening || !latestBillingData?.can_open_portal) return;
  portal.opening = true;
  renderBilling();
  try {
    const data = await callBilling(billingRoutes.openPortal, {
      body: {},
      fallbackError: 'Não foi possível abrir suas faturas.',
    });
    window.location.assign(data.url);
  } catch (error: unknown) {
    showToast(errorMessage(error, 'Não foi possível abrir suas faturas.'), 'rose');
  } finally {
    portal.opening = false;
    renderBilling();
  }
}
