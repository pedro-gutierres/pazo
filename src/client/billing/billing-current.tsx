import type { BillingSummary } from '../../billing/billing-contract';
import { pz } from '../../shared/pz-classes';
import { cx } from '../components';
import { RowMenu } from '../components/row-list';
import type { BillingScreenActions, BillingScreenState } from './billing-types';
import { planDay, planPrice } from './format';

export interface NextCharge {
  label: string;
  details: string;
  urgent?: boolean;
}

function currentOffer(data: BillingSummary) {
  return data.current_offer ?? data.plans[data.plan] ?? null;
}

const currentPlanName = (data: BillingSummary) => currentOffer(data)?.name || data.plan;

function currentPrice(data: BillingSummary) {
  if (data.plan === 'free') return 'Sem cobrança';
  const offer = currentOffer(data);
  if (!offer || !data.billing_cycle) return '';
  return `${planPrice(offer[data.billing_cycle])} por ${data.billing_cycle === 'yearly' ? 'ano' : 'mês'}`;
}

/** Próxima cobrança ou mudança prevista, na ordem de prioridade dos estados da Stripe. */
export function nextCharge(data: BillingSummary): NextCharge {
  const nextPlan = data.pending
    ? data.pending.name || data.plans[data.pending.plan]?.name || ''
    : currentPlanName(data);
  if (data.canceling_change)
    return {
      label: 'Renovação desativada',
      details: `Estamos cancelando a troca para o ${nextPlan}. Pode levar alguns minutos.`,
    };
  if (data.pending?.status === 'undoing')
    return { label: 'Desfazendo a troca', details: 'Pode levar alguns minutos.' };
  if (data.pending?.status === 'prepared')
    return { label: `Trocando para o ${nextPlan}`, details: 'Pode levar alguns minutos.' };
  if (data.usage?.grace_until || data.status === 'past_due')
    return {
      label: 'Pagamento pendente',
      details: data.usage?.grace_until
        ? `Seu plano segue até ${planDay(data.usage.grace_until)}. Pague a fatura em aberto ou troque o cartão.`
        : 'Pague a fatura em aberto ou troque o cartão.',
      urgent: true,
    };
  if (data.plan !== 'free' && data.renewal_canceled)
    return {
      label: 'Renovação desativada',
      details: data.ends_at
        ? `Você usa o ${currentPlanName(data)} até ${planDay(data.ends_at)}. Depois, volta ao Free.`
        : 'Não haverá nova cobrança.',
    };
  if (data.pending && data.auto_renew)
    return {
      label: `Troca para o ${nextPlan}`,
      details:
        (data.pending.amount == null ? '' : `${planPrice(data.pending.amount)} em `) +
        planDay(data.pending.effective_at),
    };
  if (data.auto_renew && data.ends_at && data.plan !== 'free') {
    const offer = currentOffer(data);
    const amount = offer && data.billing_cycle ? `${planPrice(offer[data.billing_cycle])} em ` : '';
    return {
      label: 'Próxima cobrança',
      details: amount + planDay(data.next_charge_at || data.ends_at),
    };
  }
  if (data.plan !== 'free' && data.has_subscription)
    return { label: 'Confirmando a renovação', details: 'Pode levar alguns minutos.' };
  return { label: '', details: '' };
}

/** Topo da página: o plano, o preço, a próxima cobrança e o que dá para mudar. */
export function CurrentPlan({
  data,
  state,
  actions,
}: {
  data: BillingSummary;
  state: BillingScreenState;
  actions: BillingScreenActions;
}) {
  const { canManage } = state;
  const next = nextCharge(data);
  const paid = data.plan !== 'free';
  const renewable =
    canManage && paid && data.has_subscription && data.enabled && !data.canceling_change;
  const late = Boolean(next.urgent && data.can_manage_payment_method);
  const canUndo =
    canManage &&
    !data.canceling_change &&
    data.pending?.status === 'applied' &&
    data.pending.plan !== 'free';
  return (
    <section
      class={`${pz.panel} flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:gap-8 sm:p-6`}
      aria-label="Plano atual"
    >
      <div class="flex shrink-0 flex-col gap-1">
        <p
          class="m-0 text-2xl font-semibold leading-tight tracking-tight text-pz-ink"
          id="billingCurrentPlan"
        >
          Plano {currentPlanName(data)}
        </p>
        <p id="billingCurrentPrice" class="m-0 text-sm text-pz-muted empty:hidden">
          {currentPrice(data)}
        </p>
      </div>
      {next.label && (
        <div
          id="billingNext"
          role="status"
          class="flex min-w-0 flex-1 flex-col gap-1 border-pz-line sm:border-l sm:pl-8"
        >
          <p
            id="billingNextLabel"
            class={cx(
              'm-0 text-[13px]',
              next.urgent ? 'font-medium text-pz-danger' : 'text-pz-muted',
            )}
          >
            {next.label}
          </p>
          <p id="billingNextDetails" class="m-0 text-[15px] font-medium text-pz-ink">
            {next.details}
          </p>
        </div>
      )}
      {canManage && (paid || canUndo) && (
        <div class="flex shrink-0 items-center gap-2 sm:ml-auto">
          {canUndo && (
            <button
              id="billingUndoPlanChange"
              type="button"
              class={pz.secondary}
              onClick={(event) => actions.undoPlanChange(event.currentTarget)}
            >
              Desfazer troca
            </button>
          )}
          {renewable && data.renewal_canceled && (
            <button
              id="billingRenewalAction"
              type="button"
              class={pz.primary}
              onClick={actions.toggleRenewal}
            >
              Reativar renovação
            </button>
          )}
          {late && (
            <button
              id="billingReplaceCard"
              type="button"
              class={pz.primary}
              onClick={(event) => actions.addCard(event.currentTarget)}
            >
              Trocar cartão
            </button>
          )}
          {paid && !late && !data.renewal_canceled && !canUndo && (
            <button
              id="billingChangePlan"
              type="button"
              class={pz.primary}
              onClick={(event) => actions.openPlans(event.currentTarget)}
            >
              Mudar de plano
            </button>
          )}
          {renewable && !data.renewal_canceled && (
            <RowMenu
              id="billingPlanMenu"
              label="Mais opções do plano"
              items={[{ label: 'Desativar renovação', onSelect: actions.toggleRenewal }]}
            />
          )}
        </div>
      )}
    </section>
  );
}
