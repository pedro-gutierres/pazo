import { errorMessage } from './dom';
import type {
  StripeCheckoutSdk,
  StripeElementHandle,
  StripeElementsInstance,
  StripeJsInstance,
} from './globals';

type BillingMetricKey = 'responses' | 'transcription' | 'images' | 'voice';

interface BillingOfferSummary {
  id: string;
  name: string;
  monthly: number;
  yearly: number;
  responses: number | null;
  transcription: number | null;
  images: number | null;
  voice: number | null;
  [key: string]: unknown;
}

interface BillingMigrationData {
  id: string;
  cycle: 'monthly' | 'yearly';
  status: string;
  effective_at: string;
  accept_by: string;
  source?: BillingOfferSummary;
  target?: BillingOfferSummary;
}

interface BillingUsageData {
  reset_at?: string | null;
  grace_until?: string | null;
  used: Record<BillingMetricKey, number>;
  available: Record<BillingMetricKey, number | null>;
}

interface BillingPayload {
  enabled: boolean;
  environment?: string;
  plan: string;
  selected?: boolean;
  status?: string | null;
  billing_cycle?: 'monthly' | 'yearly' | null;
  ends_at?: string | null;
  next_charge_at?: string | null;
  auto_renew?: boolean;
  renewal_canceled?: boolean;
  canceling_change?: boolean;
  has_subscription?: boolean;
  can_select_free?: boolean;
  can_open_portal?: boolean;
  can_manage_payment_method?: boolean;
  review?: boolean;
  plans: Record<string, BillingOfferSummary | undefined>;
  current_offer?: BillingOfferSummary | null;
  usage?: BillingUsageData | null;
  migration?: BillingMigrationData | null;
  pending?: {
    plan: string;
    name?: string;
    cycle: string;
    effective_at: string;
    status: string;
    amount?: number | null;
  } | null;
}

interface BillingPreviewData {
  plan: string;
  offer_id?: string;
  cycle: 'monthly' | 'yearly';
  amount: number;
  next_amount?: number | null;
  scheduled?: boolean;
  effective_at?: string | null;
  fingerprint?: string;
}

interface BillingErrorLike {
  code?: string;
  name?: string;
  message?: string;
}

let openingBillingPortal = false;
let planPriceFrame: number | undefined;
let billingMigration: BillingMigrationData | null | undefined;
let latestBillingData: BillingPayload | null = null;
let stripeScriptPromise: Promise<void> | null = null;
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
let paymentMethodBusy = false;
let paymentMethodOpener: HTMLElement | null = null;
let activeSetupState: {
  setupIntentId: string;
  stripe: StripeJsInstance;
  elements: StripeElementsInstance;
  paymentElement: StripeElementHandle;
} | null = null;

const planDate = (value: string | number | Date) =>
  new Date(value).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  }) + ' (Brasília)';
const planMoney = (value: number) =>
  (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quotaLabels: Record<string, string> = {
  responses: 'Respostas com IA',
  transcription: 'Transcrição',
  images: 'Análise de imagens',
  voice: 'Áudio com IA',
};

function quotaAmount(metric: string, value: number | null) {
  if (value === null) return 'Ilimitado';
  if (metric === 'transcription' || metric === 'voice') {
    const minutes = Math.floor(value / 60),
      seconds = value % 60;
    return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
  }
  return value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

function loadStripeJs(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  if (!stripeScriptPromise) {
    stripeScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://js.stripe.com/endive/stripe.js';
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        stripeScriptPromise = null;
        reject(new Error('Não foi possível carregar o formulário seguro da Stripe.'));
      };
      document.head.append(script);
    });
  }
  return stripeScriptPromise;
}

function stripeAppearance() {
  const dark = document.documentElement.classList.contains('dark');
  return {
    theme: dark ? 'night' : 'stripe',
    variables: {
      colorPrimary: dark ? '#34d399' : '#0f172a',
      colorBackground: dark ? '#1f1f1f' : '#ffffff',
      colorText: dark ? '#f5f5f5' : '#111827',
      colorDanger: '#ef4444',
      borderRadius: '10px',
    },
  };
}

function renderBillingUsage(data: BillingPayload, _canManage: boolean) {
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

function renderBillingMigration(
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

async function confirmStripeSessionOnServer(sessionId: string) {
  const response = await fetch('/api/billing/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session_id: sessionId }),
  });
  const result = (await response.json()) as { confirmed?: boolean; error?: string };
  if (!response.ok) throw new Error(result.error || 'Não foi possível confirmar o pagamento.');
  return result;
}

async function loadBilling({ signal }: { signal?: AbortSignal } = {}) {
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

function setPlanCycle(cycle: string) {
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

function closeBillingCheckoutModal(restoreFocus = true) {
  destroyCheckoutElement();
  activeCheckoutState = null;
  checkoutBusy = false;
  document.getElementById('billingCheckoutModal')?.classList.add('hidden');
  document.getElementById('billingPaymentElementWrap')?.classList.add('hidden');
  document.getElementById('billingCheckoutSummaryBox')?.classList.add('hidden');
  if (restoreFocus && checkoutOpener?.isConnected) checkoutOpener.focus();
  checkoutOpener = null;
}

async function billingPost<T = Record<string, unknown>>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as { error?: string; code?: string } & T;
  if (!response.ok) {
    throw Object.assign(new Error(result.error || 'Não foi possível preparar o pagamento.'), {
      code: result.code,
    });
  }
  return result;
}

async function openPazoCheckout(plan: string, opener?: HTMLElement | null) {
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

async function submitBillingCheckout() {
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

function closePaymentMethodModal(restoreFocus = true) {
  destroySetupElement();
  activeSetupState = null;
  paymentMethodBusy = false;
  document.getElementById('billingPaymentMethodModal')?.classList.add('hidden');
  document.getElementById('billingSetupElementWrap')?.classList.add('hidden');
  if (restoreFocus && paymentMethodOpener?.isConnected) paymentMethodOpener.focus();
  paymentMethodOpener = null;
}

async function openPaymentMethodModal(opener?: HTMLElement | null) {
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

async function submitPaymentMethodModal() {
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
