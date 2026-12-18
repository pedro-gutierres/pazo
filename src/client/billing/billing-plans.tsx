import { useLayoutEffect, useRef } from 'preact/hooks';
import type { BillingSummary, PlanLimits, PlanOffer } from '../../billing/billing-contract';
import { pz } from '../../shared/pz-classes';
import { Badge, cx } from '../components';
import { PazoIcon } from '../components/pazo-icon';
import type { BillingScreenActions, BillingScreenState, PlanCard } from './billing-types';
import { planDay, planMetrics, quotaAmount } from './format';

const segment =
  'pz-segment relative cursor-pointer has-[:checked]:bg-pz-panel has-[:checked]:text-pz-ink has-[:checked]:shadow-[0_1px_2px_rgb(0_0_0/0.08)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-pz-accent';

const compared: Array<[keyof PlanLimits, string]> = [['workspaces', 'Negócios'], ...planMetrics];

export interface PlanDifference {
  name: string;
  value: string;
  change: string;
  better: boolean;
}

/** O que cada plano oferece e quanto muda em relação ao atual. */
export function planDifferences(offer: PlanOffer, current: PlanOffer | null): PlanDifference[] {
  return compared.map(([metric, name]) => {
    const amount = offer[metric];
    const mine = current ? current[metric] : amount;
    const value = amount === 0 ? 'Não tem' : quotaAmount(metric, amount);
    if (amount === mine) return { name, value, change: '', better: false };
    const better = amount === null || (mine !== null && amount > mine);
    const change =
      amount === null || mine === null
        ? better
          ? 'mais'
          : 'menos'
        : `${better ? '+' : '−'}${quotaAmount(metric, Math.abs(amount - mine))}`;
    return { name, value, change, better };
  });
}

/** Meses que saem de graça no anual, quando a conta fecha igual em todos os planos pagos. */
export function freeMonths(cards: PlanCard[]) {
  const months = cards
    .filter((card) => card.monthly > 0)
    .map((card) => Math.round(12 - (card.yearly * 12) / card.monthly));
  return months.length && months.every((value) => value === months[0])
    ? Math.max(0, months[0]!)
    : 0;
}

/** Por que um plano não pode ser escolhido agora; vazio quando pode. */
function planState(state: BillingScreenState, tier: string) {
  const { data, cycle } = state;
  const current = Boolean(data && tier === data.plan && data.selected);
  const scheduled = data?.pending?.plan === tier && data.pending.status === 'applied';
  const freeUnavailable = data !== null && tier === 'free' && !data.can_select_free;
  const currentOfferHere = !data?.current_offer || data.current_offer.id === data.plans[tier]?.id;
  const sameCycle = !data?.billing_cycle || data.billing_cycle === cycle;
  const nothingToChange = current && (tier === 'free' || (currentOfferHere && sameCycle));
  return {
    current,
    scheduled,
    freeUnavailable,
    hidden: scheduled || freeUnavailable || nothingToChange,
    disabled:
      !data ||
      state.failed ||
      !state.canManage ||
      (tier !== 'free' && !data.enabled) ||
      Boolean(data.pending || data.migration || data.review),
  };
}

function chooseLabel(card: PlanCard, current: boolean, cycle: string) {
  if (card.tier === 'free') return 'Usar o Free';
  if (current) return cycle === 'yearly' ? 'Passar para o anual' : 'Passar para o mensal';
  return `Escolher ${card.name}`;
}

function PlanOfferCard({
  card,
  state,
  actions,
}: {
  card: PlanCard;
  state: BillingScreenState;
  actions: BillingScreenActions;
}) {
  const { data, cycle } = state;
  const { tier } = card;
  const offer = data?.plans[tier];
  const status = planState(state, tier);
  const paying =
    data && data.plan !== 'free' ? (data.current_offer ?? data.plans[data.plan]) : null;
  const price = state.prices[tier] ?? card[cycle];
  const emphasized = paying ? status.current : tier === 'pro';
  return (
    <article
      class={cx(
        'flex min-w-0 flex-col gap-4 rounded-xl border bg-pz-panel p-5 transition-colors',
        emphasized ? 'border-pz-primary ring-1 ring-pz-primary' : 'border-pz-line',
      )}
      data-plan={tier}
      aria-labelledby={`plan-${tier}`}
      hidden={Boolean(data && !offer)}
    >
      <div class="flex min-h-[22px] items-center justify-between gap-2">
        <h3 id={`plan-${tier}`} class="m-0 text-base font-semibold text-pz-ink">
          {card.name}
        </h3>
        {(status.current || status.scheduled) && (
          <span id={`plan-${tier}-badge`}>
            <Badge>
              {status.current
                ? 'Plano atual'
                : data?.canceling_change
                  ? 'Cancelando troca'
                  : 'Troca agendada'}
            </Badge>
          </span>
        )}
      </div>
      {tier === 'free' ? (
        <p class="m-0 text-[2rem] font-semibold leading-none tracking-tight text-pz-ink">Grátis</p>
      ) : (
        <p class="m-0 flex items-baseline gap-1.5 text-pz-ink">
          <span class="text-sm font-medium">R$</span>
          <b
            class="text-[2rem] font-semibold leading-none tracking-tight tabular-nums"
            data-plan-price
          >
            {price.toLocaleString('pt-BR')}
          </b>
          <span class="text-[13px] text-pz-muted">
            {cycle === 'yearly' ? '/ mês no anual' : '/ mês'}
          </span>
        </p>
      )}
      {offer ? (
        <dl class="m-0 flex flex-1 flex-col gap-2.5 border-t border-pz-line pt-4 text-[13px]">
          {planDifferences(offer, paying ?? null).map((item) => (
            <div key={item.name} class="flex items-baseline justify-between gap-3">
              <dt class="text-pz-muted">{item.name}</dt>
              <dd class="m-0 flex items-baseline gap-1.5 text-right font-medium tabular-nums text-pz-ink">
                {item.change && (
                  <span
                    class={cx('font-normal', item.better ? 'text-pz-success' : 'text-pz-danger')}
                  >
                    {item.change}
                  </span>
                )}
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <ul class="m-0 flex flex-1 list-none flex-col gap-2 border-t border-pz-line p-0 pt-4 text-[13px] text-pz-ink">
          {card.features.map((feature) => (
            <li key={feature}>{feature}</li>
          ))}
        </ul>
      )}
      {!status.hidden && (
        <button
          id={`checkout-${tier}`}
          type="button"
          disabled={status.disabled}
          class={`${emphasized ? pz.primary : pz.secondary} min-h-11 w-full`}
          onClick={(event) => actions.checkout(tier, event.currentTarget)}
        >
          {chooseLabel(card, status.current, cycle)}
        </button>
      )}
      {status.freeUnavailable && !status.current && (
        <p class={pz.hint}>Para voltar ao Free, desative a renovação.</p>
      )}
    </article>
  );
}

/** Escolha de plano: frequência e cartões. Aparece na página do Free e na janela de quem paga. */
export function PlanPicker({
  state,
  actions,
}: {
  state: BillingScreenState;
  actions: BillingScreenActions;
}) {
  const { cycle } = state;
  const months = freeMonths(state.cards);
  return (
    <section id="plano" class="flex flex-col gap-5" aria-label="Planos disponíveis">
      <fieldset
        class="pz-segmented m-0 mx-auto w-full max-w-xs border-0"
        aria-label="Frequência de cobrança"
      >
        {(
          [
            ['monthly', 'Mensal'],
            ['yearly', 'Anual'],
          ] as const
        ).map(([option, name]) => (
          <label key={option} class={segment}>
            <input
              type="radio"
              name="planCycle"
              value={option}
              checked={cycle === option}
              class="absolute inset-0 m-0 cursor-pointer opacity-0"
              onChange={() => actions.setCycle(option)}
            />
            <span>{name}</span>
            {option === 'yearly' && months > 0 && (
              <span class="text-pz-success">
                {months === 1 ? '1 mês grátis' : `${months} meses grátis`}
              </span>
            )}
          </label>
        ))}
      </fieldset>
      <div id="planOffers" data-cycle={cycle} class="grid grid-cols-1 gap-4 md:grid-cols-3">
        {state.cards.map((card) => (
          <PlanOfferCard key={card.tier} card={card} state={state} actions={actions} />
        ))}
      </div>
    </section>
  );
}

function changeHint(data: BillingSummary) {
  if (data.migration) return 'Responda primeiro à nova oferta que está na página.';
  if (data.review) return 'Há uma cobrança em análise. Quando terminar, dá para trocar.';
  if (data.pending) return 'Já há uma troca em andamento.';
  if (!data.ends_at) return '';
  return `A troca vale a partir da próxima cobrança, em ${planDay(data.ends_at)}.`;
}

/** Janela "Mudar de plano" de quem já paga, comparando cada plano com o atual. */
export function PlansDialog({
  data,
  state,
  actions,
}: {
  data: BillingSummary;
  state: BillingScreenState;
  actions: BillingScreenActions;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const open = state.plansOpen;
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      id="billingPlansDialog"
      class="pz-plans-dialog pz-root font-pz rounded-xl border border-pz-line bg-pz-bg p-5 text-pz-ink sm:p-6"
      aria-labelledby="billingPlansTitle"
      onCancel={(event) => {
        event.preventDefault();
        actions.closePlans();
      }}
    >
      {open && (
        <div class="flex flex-col gap-5">
          <div class="flex items-start justify-between gap-3">
            <div class="flex flex-col gap-1">
              <h2 id="billingPlansTitle" class="m-0 text-lg font-semibold text-pz-ink">
                Mudar de plano
              </h2>
              <p class={`${pz.hint} empty:hidden`}>{changeHint(data)}</p>
            </div>
            <button
              type="button"
              class={pz.iconButton}
              aria-label="Fechar planos"
              onClick={actions.closePlans}
            >
              <PazoIcon name="close" class="h-4 w-4" />
            </button>
          </div>
          <PlanPicker state={state} actions={actions} />
        </div>
      )}
    </dialog>
  );
}
