import type {
  BillingMigrationData,
  BillingPayload,
  BillingMetricKey,
  BillingOfferSummary,
  BillingErrorLike,
} from './types';
import { planDate, quotaLabels, quotaAmount, planMoney } from './format';
import { confirmStripeSessionOnServer, openPazoCheckout } from './checkout';
import { openingBillingPortal } from '../billing-page';
import { paymentMethodBusy } from './payment-method';

let planPriceFrame: number | undefined;
export let billingMigration: BillingMigrationData | null | undefined;
export let latestBillingData: BillingPayload | null = null;

export function renderBillingUsage(data: BillingPayload, _canManage: boolean) {
  if (!data.usage) return;
  const usage = data.usage;
  document.getElementById('billingQuota')?.classList.remove('hidden');
  const resetEl = document.getElementById('billingQuotaReset');
  if (resetEl) {
    resetEl.textContent = usage.reset_at
      ? 'Próxima reposição das cotas em ' + planDate(usage.reset_at)
      : 'Reposição após confirmação do pagamento. Tolerância até ' +
        planDate(usage.grace_until ?? '') +
        '.';
  }
  const rows = (Object.entries(quotaLabels) as Array<[BillingMetricKey, string]>).map(
    ([metric, label]) => {
      const row = document.createElement('div');
      const title = document.createElement('dt');
      const value = document.createElement('dd');
      title.textContent = label;
      value.textContent = `${quotaAmount(metric, usage.used[metric] || 0)} usado · ${quotaAmount(metric, usage.available[metric])} disponível`;
      row.append(title, value);
      return row;
    },
  );
  document.getElementById('billingQuotaList')?.replaceChildren(...rows);
}

export function renderBillingMigration(
  migration: BillingMigrationData | null | undefined,
  canManage: boolean,
) {
  billingMigration = migration;
  document
    .getElementById('billingMigration')
    ?.classList.toggle('hidden', !migration?.source || !migration?.target);
  if (!migration?.source || !migration?.target) return;
  const describe = (offer: BillingOfferSummary) =>
    `${offer.name} · ${planMoney(offer[migration.cycle])}${migration.cycle === 'yearly' ? '/ano' : '/mês'}` +
    ` · ${(Object.entries(quotaLabels) as Array<[BillingMetricKey, string]>)
      .map(([metric, label]) => `${label} ${quotaAmount(metric, offer[metric])}`)
      .join(' · ')}` +
    ' · Agendas ilimitadas';
  document.getElementById('billingMigrationOld')!.textContent =
    'Oferta atual · ' + describe(migration.source);
  document.getElementById('billingMigrationNew')!.textContent =
    'Nova oferta · ' + describe(migration.target);
  document.getElementById('billingMigrationDates')!.textContent =
    migration.status === 'accepted'
      ? 'Aceite registrado. Renovação prevista para ' + planDate(migration.effective_at) + '.'
      : migration.status === 'review'
        ? 'A atualização está em análise.'
        : `Mudança prevista para ${planDate(migration.effective_at)}. Aceite até ${planDate(migration.accept_by)}. Sem aceite, o plano passa ao Free ao fim do período pago.`;
  document
    .getElementById('billingMigrationAccept')
    ?.classList.toggle(
      'hidden',
      !canManage || migration.status !== 'offered' || Date.parse(migration.accept_by) <= Date.now(),
    );
}

export async function loadBilling({ signal }: { signal?: AbortSignal } = {}) {
  try {
    if (typeof location !== 'undefined' && location.search) {
      const search = new URLSearchParams(location.search);
      const returningSessionId = search.get('checkout_session_id');
      if (returningSessionId && returningSessionId.startsWith('cs_')) {
        search.delete('checkout_session_id');
        const nextUrl =
          location.pathname + (search.toString() ? '?' + search.toString() : '') + location.hash;
        history.replaceState(null, '', nextUrl);
        try {
          const confirmed = await confirmStripeSessionOnServer(returningSessionId);
          if (confirmed?.confirmed) showToast?.('Pagamento confirmado! Plano atualizado.');
        } catch {
          showToast?.('Estamos conferindo a confirmação do pagamento.', 'amber');
        }
      }
    }

    const response = await fetch('/api/billing', { signal });
    const data = (await response.json()) as BillingPayload;
    if (!response.ok) throw new Error();
    latestBillingData = data;

    const canManage =
      window.currentUser?.canManageBilling === true ||
      (typeof currentUser !== 'undefined' && currentUser?.canManageBilling === true);
    document.getElementById('billingAvailability')!.textContent =
      data.environment === 'sandbox' && data.enabled
        ? 'Ambiente de testes da Stripe. Nenhuma cobrança real.'
        : !data.enabled
          ? 'Pagamento temporariamente indisponível.'
          : '';
    const currentPlan = data.current_offer?.name || data.plans[data.plan]?.name || data.plan;
    document.getElementById('billingCurrentPlan')!.textContent = 'Plano ' + currentPlan;
    document.getElementById('billingValidity')!.textContent =
      data.plan === 'free'
        ? 'Sem cobrança'
        : data.usage?.grace_until
          ? 'Acesso temporário até ' + planDate(data.usage.grace_until)
          : data.ends_at
            ? 'Acesso pago até ' + planDate(data.ends_at)
            : 'Acesso ativo';

    renderBillingUsage(data, canManage);
    renderBillingMigration(data.migration, canManage);
    document.getElementById('billingReview')?.classList.toggle('hidden', !data.review);
    document
      .getElementById('billingChangeActions')
      ?.classList.toggle(
        'hidden',
        !canManage ||
          data.canceling_change ||
          data.pending?.status !== 'applied' ||
          data.pending.plan === 'free',
      );

    const nextPlan = data.pending
      ? data.pending.name || data.plans[data.pending.plan]?.name
      : currentPlan;
    let nextLabel = '',
      nextDetails = '';
    if (data.canceling_change) {
      nextLabel = 'Renovação desativada';
      nextDetails = 'A Stripe está confirmando o cancelamento da troca para o ' + nextPlan + '.';
    } else if (data.pending?.status === 'undoing') {
      nextLabel = 'Desfazendo troca';
      nextDetails = 'Aguardando a confirmação da Stripe.';
    } else if (data.pending?.status === 'prepared') {
      nextLabel = 'Troca em confirmação';
      nextDetails = 'Aguardando a confirmação da troca para o ' + nextPlan + '.';
    } else if (data.usage?.grace_until || data.status === 'past_due') {
      nextLabel = 'Pagamento pendente';
      nextDetails = 'Atualize seu cartão ou confira a cobrança na Stripe.';
    } else if (data.plan !== 'free' && data.renewal_canceled) {
      nextLabel = 'Renovação desativada';
      nextDetails =
        'O plano termina ao fim do período pago, sem nova cobrança automática.' +
        (data.ends_at ? ' O Free começa em ' + planDate(data.ends_at) + '.' : '');
    } else if (data.pending && data.auto_renew) {
      nextLabel = 'Troca agendada para o ' + nextPlan;
      nextDetails =
        'Cobrança prevista ' +
        (data.pending.amount == null ? '' : 'de ' + planMoney(data.pending.amount) + ' ') +
        'para ' +
        planDate(data.pending.effective_at) +
        '. O acesso muda após o pagamento.';
    } else if (data.auto_renew && data.ends_at && data.plan !== 'free') {
      nextLabel = 'Próxima renovação do ' + currentPlan;
      nextDetails = planDate(data.next_charge_at || data.ends_at);
    } else if (data.plan !== 'free' && data.has_subscription) {
      nextLabel = 'Renovação em confirmação';
      nextDetails = 'Aguardando a atualização da Stripe.';
    }

    document.getElementById('billingNext')?.classList.toggle('hidden', !nextLabel);
    document.getElementById('billingNextLabel')!.textContent = nextLabel;
    document.getElementById('billingNextDetails')!.textContent = nextDetails;

    const portalActions = document.getElementById('billingPortalActions');
    const portalButton = document.getElementById('billingPortal') as HTMLButtonElement | null;
    const pmButton = document.getElementById(
      'billingUpdatePaymentMethod',
    ) as HTMLButtonElement | null;
    const renewalButton = document.getElementById(
      'billingRenewalAction',
    ) as HTMLButtonElement | null;
    const canManageCustomer = Boolean(
      canManage && (data.can_open_portal || data.can_manage_payment_method),
    );
    portalActions?.classList.toggle('hidden', !canManageCustomer);
    if (portalButton) portalButton.disabled = !data.can_open_portal || openingBillingPortal;
    if (pmButton) {
      pmButton.classList.toggle('hidden', !data.can_manage_payment_method);
      pmButton.disabled = !data.can_manage_payment_method || paymentMethodBusy;
    }
    if (renewalButton) {
      const showRenewal = Boolean(
        canManage &&
          data.plan !== 'free' &&
          data.has_subscription &&
          data.enabled &&
          !data.canceling_change,
      );
      renewalButton.classList.toggle('hidden', !showRenewal);
      renewalButton.textContent = data.renewal_canceled
        ? 'Reativar renovação'
        : 'Desativar renovação';
      renewalButton.disabled = !showRenewal;
    }

    for (const card of document.querySelectorAll(
      '#planOffers [data-plan]',
    ) as Iterable<HTMLElement>) {
      const tier = card.dataset.plan!,
        plan = data.plans[tier];
      if (!plan) {
        card.hidden = true;
        continue;
      }
      const current = tier === data.plan && data.selected;
      const scheduled = data.pending?.plan === tier && data.pending.status === 'applied';
      const freeUnavailable =
        tier === 'free' &&
        (data.can_select_free === false ||
          (data.can_select_free === undefined && data.plan !== 'free'));
      const actions = card.querySelector<HTMLElement>('.pazo-plan-actions')!;
      const blocked = Boolean(scheduled || freeUnavailable || (current && tier === 'free'));
      actions.dataset.blocked = String(blocked);
      actions.dataset.currentCycle =
        current && data.current_offer?.id === plan.id
          ? data.billing_cycle || 'all'
          : current && !data.current_offer
            ? 'all'
            : '';
      const hidden =
        blocked ||
        actions.dataset.currentCycle === 'all' ||
        actions.dataset.currentCycle === document.getElementById('planOffers')?.dataset.cycle;
      actions.classList.toggle('hidden', hidden);
      for (const button of actions.querySelectorAll<HTMLButtonElement>('button')) {
        button.disabled =
          blocked ||
          !canManage ||
          (tier !== 'free' && !data.enabled) ||
          Boolean(data.pending) ||
          Boolean(data.migration) ||
          Boolean(data.review);
      }
      const badge = card.querySelector<HTMLElement>('.pazo-price-badge')!;
      badge.classList.toggle('hidden', !current && !scheduled);
      badge.textContent = current
        ? 'Plano atual'
        : data.canceling_change
          ? 'Cancelando troca'
          : 'Troca agendada';
    }

    if (typeof location !== 'undefined' && location.search) {
      const search = new URLSearchParams(location.search);
      const requestedPlan = search.get('checkout_plan');
      const requestedCycle = search.get('checkout_cycle');
      if (requestedPlan) {
        search.delete('checkout_plan');
        search.delete('checkout_cycle');
        const nextUrl =
          location.pathname + (search.toString() ? '?' + search.toString() : '') + location.hash;
        history.replaceState(null, '', nextUrl);
        if (requestedCycle === 'monthly' || requestedCycle === 'yearly')
          setPlanCycle(requestedCycle);
        void openPazoCheckout(requestedPlan);
      }
    }
  } catch (err: unknown) {
    if (signal?.aborted || (err as BillingErrorLike | null)?.name === 'AbortError') return;
    const avail = document.getElementById('billingAvailability');
    if (avail)
      avail.textContent = 'Não foi possível atualizar o plano. Recarregue para tentar novamente.';
    for (const button of document.querySelectorAll(
      '.pazo-plan-actions button, #billingPortal',
    ) as Iterable<HTMLButtonElement>) {
      button.disabled = true;
    }
  }
}

export function setPlanCycle(cycle: string) {
  const offers = document.getElementById('planOffers');
  if (!offers || offers.dataset.cycle === cycle) return;
  offers.dataset.cycle = cycle;
  for (const actions of offers.querySelectorAll('.pazo-plan-actions') as Iterable<HTMLElement>) {
    actions.classList.toggle(
      'hidden',
      actions.dataset.blocked === 'true' ||
        actions.dataset.currentCycle === 'all' ||
        actions.dataset.currentCycle === cycle,
    );
  }
  if (typeof cancelAnimationFrame === 'function' && planPriceFrame !== undefined) {
    cancelAnimationFrame(planPriceFrame);
  }

  const prices = Array.from(
    offers.querySelectorAll<HTMLElement>('[data-yearly][data-monthly]'),
    (element) => ({
      element,
      start: Number(element.dataset.value),
      end: Number(element.dataset[cycle]),
    }),
  );
  const display = (element: HTMLElement, value: number) => {
    element.dataset.value = String(value);
    element.textContent = value.toLocaleString('pt-BR');
  };
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    for (const { element, end } of prices) display(element, end);
    return;
  }
  let startedAt: number | undefined;
  function animate(now: number) {
    startedAt ??= now;
    const progress = Math.min((now - startedAt) / 320, 1);
    const eased = 1 - (1 - progress) ** 2;
    for (const { element, start, end } of prices)
      display(element, progress === 1 ? end : Math.round(start + (end - start) * eased));
    if (progress < 1) planPriceFrame = requestAnimationFrame(animate);
  }
  planPriceFrame = requestAnimationFrame(animate);
}
