import type {
  BillingSummary,
  OfferMigration,
  PlanMetric,
  PlanOffer,
} from '../../billing/billing-contract';
import { pz } from '../../shared/pz-classes';
import { cx } from '../components';
import type { Cycle, PlanCard } from './billing-types';
import { BillingDialogs } from './dialogs';
import { planDate, planMoney, quotaAmount, quotaLabels } from './format';

export interface BillingScreenState {
  cards: PlanCard[];
  /** Preço exibido de cada plano durante a animação da troca de ciclo. */
  prices: Record<string, number>;
  cycle: Cycle;
  data: BillingSummary | null;
  canManage: boolean;
  /** A conta ainda não tem negócio: dá para ver os planos, não para escolher. */
  needsBusiness: boolean;
  failed: boolean;
  openingPortal: boolean;
}

export interface BillingScreenActions {
  createBusiness: () => void;
  setCycle: (cycle: Cycle) => void;
  checkout: (tier: string, opener: HTMLButtonElement) => void;
  updatePaymentMethod: (opener: HTMLButtonElement) => void;
  toggleRenewal: (button: HTMLButtonElement) => void;
  openPortal: () => void;
  undoPlanChange: (button: HTMLButtonElement) => void;
  acceptOffer: (button: HTMLButtonElement) => void;
}

const textButton =
  'inline-flex min-h-9 items-center rounded-lg px-2 text-sm font-medium text-pz-ink underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const label = 'm-0 text-[13px] font-medium text-pz-muted';
const value = 'm-0 text-sm text-pz-ink';
const segment =
  'pz-segment relative cursor-pointer has-[:checked]:bg-pz-panel has-[:checked]:text-pz-ink has-[:checked]:shadow-[0_1px_2px_rgb(0_0_0/0.08)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-pz-accent';
const metrics = Object.entries(quotaLabels) as Array<[PlanMetric, string]>;

function currentPlanName(data: BillingSummary) {
  return data.current_offer?.name || data.plans[data.plan]?.name || data.plan;
}

function validity(data: BillingSummary) {
  if (data.plan === 'free') return 'Sem cobrança';
  if (data.usage?.grace_until) return 'Acesso temporário até ' + planDate(data.usage.grace_until);
  if (data.ends_at) return 'Acesso pago até ' + planDate(data.ends_at);
  return 'Acesso ativo';
}

/** Próxima cobrança ou mudança prevista, na ordem de prioridade dos estados da Stripe. */
export function nextCharge(data: BillingSummary): { label: string; details: string } {
  const currentPlan = currentPlanName(data);
  const nextPlan = data.pending
    ? data.pending.name || data.plans[data.pending.plan]?.name
    : currentPlan;
  if (data.canceling_change)
    return {
      label: 'Renovação desativada',
      details: 'Estamos cancelando a troca para o ' + nextPlan + '. Pode levar alguns minutos.',
    };
  if (data.pending?.status === 'undoing')
    return {
      label: 'Desfazendo troca',
      details: 'Estamos confirmando a mudança. Pode levar alguns minutos.',
    };
  if (data.pending?.status === 'prepared')
    return {
      label: 'Troca em confirmação',
      details: 'Estamos confirmando a troca para o ' + nextPlan + '. Pode levar alguns minutos.',
    };
  if (data.usage?.grace_until || data.status === 'past_due')
    return {
      label: 'Pagamento pendente',
      details: 'Atualize seu cartão ou veja a cobrança em aberto.',
    };
  if (data.plan !== 'free' && data.renewal_canceled)
    return {
      label: 'Renovação desativada',
      details:
        'O plano termina ao fim do período pago, sem nova cobrança automática.' +
        (data.ends_at ? ' O Free começa em ' + planDate(data.ends_at) + '.' : ''),
    };
  if (data.pending && data.auto_renew)
    return {
      label: 'Troca agendada para o ' + nextPlan,
      details:
        'Cobrança prevista ' +
        (data.pending.amount == null ? '' : 'de ' + planMoney(data.pending.amount) + ' ') +
        'para ' +
        planDate(data.pending.effective_at) +
        '. O acesso muda após o pagamento.',
    };
  if (data.auto_renew && data.ends_at && data.plan !== 'free')
    return {
      label: 'Próxima renovação do ' + currentPlan,
      details: planDate(data.next_charge_at || data.ends_at),
    };
  if (data.plan !== 'free' && data.has_subscription)
    return {
      label: 'Renovação em confirmação',
      details: 'Estamos confirmando a renovação. Pode levar alguns minutos.',
    };
  return { label: '', details: '' };
}

function availability(state: BillingScreenState) {
  if (state.failed) return 'Não foi possível atualizar o plano. Recarregue para tentar novamente.';
  const data = state.data;
  if (!data) return '';
  if (!data.enabled) return 'Pagamento temporariamente indisponível.';
  return data.environment === 'sandbox' ? 'Modo de teste: nenhuma cobrança é real.' : '';
}

function CurrentPlan({
  state,
  actions,
}: {
  state: BillingScreenState;
  actions: BillingScreenActions;
}) {
  const { data, canManage } = state;
  const next = data ? nextCharge(data) : { label: '', details: '' };
  const canManageCustomer = Boolean(
    data && canManage && (data.can_open_portal || data.can_manage_payment_method),
  );
  const showRenewal = Boolean(
    data &&
      canManage &&
      data.plan !== 'free' &&
      data.has_subscription &&
      data.enabled &&
      !data.canceling_change,
  );
  return (
    <section
      class={`${pz.panel} grid grid-cols-1 items-start gap-4 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]`}
      aria-label="Plano atual"
    >
      <div class="flex flex-col gap-1">
        <p class="m-0 text-base font-semibold text-pz-ink" id="billingCurrentPlan">
          {data ? 'Plano ' + currentPlanName(data) : 'Plano atual'}
        </p>
        <p id="billingValidity" class={label}>
          {data ? validity(data) : 'Consultando...'}
        </p>
      </div>
      <div id="billingNext" class={cx('flex flex-col gap-1', !next.label && 'hidden')}>
        <p class={label} id="billingNextLabel">
          {next.label}
        </p>
        <p id="billingNextDetails" class={value} role="status">
          {next.details}
        </p>
      </div>
      <div
        id="billingPortalActions"
        class={cx('flex flex-wrap items-center gap-1', !canManageCustomer && 'hidden')}
      >
        <button
          id="billingUpdatePaymentMethod"
          type="button"
          class={cx(textButton, !data?.can_manage_payment_method && 'hidden')}
          disabled={!data?.can_manage_payment_method}
          onClick={(event) => actions.updatePaymentMethod(event.currentTarget)}
        >
          Alterar cartão
        </button>
        <button
          id="billingRenewalAction"
          type="button"
          class={cx(textButton, !showRenewal && 'hidden')}
          disabled={!showRenewal}
          onClick={(event) => actions.toggleRenewal(event.currentTarget)}
        >
          {data?.renewal_canceled ? 'Reativar renovação' : 'Desativar renovação'}
        </button>
        <button
          id="billingPortal"
          type="button"
          class={textButton}
          disabled={!data?.can_open_portal || state.openingPortal || state.failed}
          onClick={actions.openPortal}
        >
          Ver faturas e pagamentos
        </button>
      </div>
    </section>
  );
}

function describeOffer(offer: PlanOffer, cycle: Cycle) {
  return (
    `${offer.name} · ${planMoney(offer[cycle])}${cycle === 'yearly' ? '/ano' : '/mês'}` +
    ` · ${metrics.map(([metric, name]) => `${name} ${quotaAmount(metric, offer[metric])}`).join(' · ')}` +
    ' · Agendas ilimitadas'
  );
}

function migrationDates(migration: OfferMigration) {
  if (migration.status === 'accepted')
    return 'Tudo certo. Renovação prevista para ' + planDate(migration.effective_at) + '.';
  if (migration.status === 'review') return 'A atualização está em análise.';
  return `Mudança prevista para ${planDate(migration.effective_at)}. Aceite até ${planDate(migration.accept_by)}. Sem aceite, o plano passa ao Free ao fim do período pago.`;
}

function Migration({
  migration,
  canManage,
  actions,
}: {
  migration: OfferMigration;
  canManage: boolean;
  actions: BillingScreenActions;
}) {
  const source = migration.source;
  const target = migration.target;
  if (!source || !target) return null;
  const canAccept =
    canManage && migration.status === 'offered' && Date.parse(migration.accept_by) > Date.now();
  return (
    <section
      id="billingMigration"
      class={`${pz.panel} flex flex-col gap-2 p-5`}
      aria-labelledby="billingMigrationTitle"
    >
      <h3 id="billingMigrationTitle" class="m-0 text-base font-semibold text-pz-ink">
        Nova oferta na próxima renovação
      </h3>
      <p id="billingMigrationDates" class={label}>
        {migrationDates(migration)}
      </p>
      <p id="billingMigrationOld" class={value}>
        {'Oferta atual · ' + describeOffer(source, migration.cycle)}
      </p>
      <p id="billingMigrationNew" class={value}>
        {'Nova oferta · ' + describeOffer(target, migration.cycle)}
      </p>
      {canAccept && (
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button
            id="billingMigrationAccept"
            class={pz.primary}
            type="button"
            onClick={(event) => actions.acceptOffer(event.currentTarget)}
          >
            Aceitar nova oferta
          </button>
        </div>
      )}
    </section>
  );
}

function Quota({ data }: { data: BillingSummary }) {
  const usage = data.usage;
  if (!usage) return null;
  return (
    <section
      id="billingQuota"
      class={`${pz.panel} flex flex-col gap-3 p-5`}
      aria-labelledby="billingQuotaTitle"
    >
      <div class="flex flex-col gap-1">
        <h3 id="billingQuotaTitle" class="m-0 text-base font-semibold text-pz-ink">
          Uso deste mês
        </h3>
        <p id="billingQuotaReset" class={label}>
          {usage.reset_at
            ? 'Renova em ' + planDate(usage.reset_at)
            : 'Renova quando o pagamento for confirmado. Você pode usar até ' +
              planDate(usage.grace_until ?? '') +
              '.'}
        </p>
      </div>
      <dl
        id="billingQuotaList"
        class="m-0 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3 [&>div]:rounded-lg [&>div]:border [&>div]:border-pz-line [&>div]:p-3 [&_dd]:m-0 [&_dd]:mt-1 [&_dd]:text-[13px] [&_dd]:tabular-nums [&_dd]:text-pz-muted [&_dt]:text-sm [&_dt]:font-medium [&_dt]:text-pz-ink"
      >
        {metrics.map(([metric, name]) => (
          <div key={metric}>
            <dt>{name}</dt>
            <dd>
              {`${quotaAmount(metric, usage.used[metric] || 0)} usado · ${quotaAmount(metric, usage.available[metric])} disponível`}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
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
  const featured = tier === 'pro';
  const plan = data?.plans[tier];
  const current = Boolean(data && tier === data.plan && data.selected);
  const scheduled = data?.pending?.plan === tier && data.pending.status === 'applied';
  const freeUnavailable =
    data !== null &&
    tier === 'free' &&
    (data.can_select_free === false ||
      (data.can_select_free === undefined && data.plan !== 'free'));
  const blocked = Boolean(scheduled || freeUnavailable || (current && tier === 'free'));
  const currentCycle =
    current && plan && data?.current_offer?.id === plan.id
      ? data.billing_cycle || 'all'
      : current && !data?.current_offer
        ? 'all'
        : '';
  const actionsHidden = blocked || currentCycle === 'all' || currentCycle === cycle;
  const disabled =
    !data ||
    state.failed ||
    blocked ||
    !state.canManage ||
    (tier !== 'free' && !data.enabled) ||
    Boolean(data.pending || data.migration || data.review);
  const price = state.prices[tier] ?? card[cycle];
  return (
    <article
      class={cx(
        'flex min-w-0 flex-col gap-4 rounded-xl border bg-pz-panel p-5',
        featured ? 'border-pz-primary ring-1 ring-pz-primary' : 'border-pz-line',
      )}
      data-plan={tier}
      aria-labelledby={`plan-${tier}`}
      hidden={Boolean(data && !plan)}
    >
      <div class="flex items-center justify-between gap-2">
        <h3 id={`plan-${tier}`} class="m-0 text-base font-semibold text-pz-ink">
          Plano {card.name}
        </h3>
        <span
          id={`plan-${tier}-badge`}
          data-plan-badge
          class={cx(
            'inline-flex h-[22px] items-center rounded bg-pz-soft px-2 text-xs font-medium text-pz-ink',
            !current && !scheduled && 'hidden',
          )}
        >
          {current ? 'Plano atual' : data?.canceling_change ? 'Cancelando troca' : 'Troca agendada'}
        </span>
      </div>
      <div class="flex flex-col gap-1.5">
        {tier === 'free' ? (
          <>
            <p class="m-0 text-[2rem] font-semibold leading-none tracking-tight text-pz-ink">
              Grátis
            </p>
            <p class="m-0 min-h-5 text-[13px] text-pz-muted">Sem cobrança.</p>
          </>
        ) : (
          <>
            <p class="m-0 flex items-baseline gap-1.5 text-pz-ink">
              <span class="text-sm font-medium">R$</span>
              <b
                class="text-[2rem] font-semibold leading-none tracking-tight tabular-nums"
                data-yearly={card.yearly}
                data-monthly={card.monthly}
                data-value={price}
              >
                {price.toLocaleString('pt-BR')}
              </b>
              <span class="text-[13px] text-pz-muted">
                / mês<span data-plan-cycle="yearly"> no anual</span>
              </span>
            </p>
            <p class="m-0 min-h-5 text-[13px] text-pz-muted" data-plan-cycle="monthly">
              Cobrança mensal
            </p>
          </>
        )}
      </div>
      <ul class="m-0 flex flex-1 list-none flex-col gap-2 border-t border-pz-line p-0 pt-4 text-[13px] text-pz-ink">
        {card.features.map((feature) => (
          <li key={feature} class="flex gap-2">
            <span
              aria-hidden="true"
              class="mt-1.5 h-1.5 w-1.5 shrink-0 rotate-45 rounded-[1px] bg-pz-muted"
            />
            <span>{feature}</span>
          </li>
        ))}
      </ul>
      <div id={`checkout-${tier}`} data-plan-actions class={cx('grid', actionsHidden && 'hidden')}>
        <button
          type="button"
          disabled={disabled}
          data-plan-action="checkout"
          class={`${featured ? pz.primary : pz.secondary} min-h-11 w-full`}
          onClick={(event) => actions.checkout(tier, event.currentTarget)}
        >
          {tier === 'free' ? 'Usar plano Free' : `Escolher plano ${card.name}`}
        </button>
      </div>
    </article>
  );
}

/** Aba Plano: plano atual, oferta nova, cotas, planos disponíveis e as janelas de pagamento. */
export function BillingScreen({
  state,
  actions,
}: {
  state: BillingScreenState;
  actions: BillingScreenActions;
}) {
  const { data, canManage, cycle } = state;
  const showUndo = Boolean(
    data &&
      canManage &&
      !data.canceling_change &&
      data.pending?.status === 'applied' &&
      data.pending.plan !== 'free',
  );
  return (
    <>
      <h2 class="m-0 text-xl font-semibold text-pz-ink">Seu plano</h2>
      {state.needsBusiness ? (
        <section
          id="billingNeedsBusiness"
          class={`${pz.panel} flex flex-wrap items-center justify-between gap-3 p-5`}
        >
          <p class={value}>Para escolher um plano, crie um negócio primeiro.</p>
          <button type="button" class={pz.primary} onClick={actions.createBusiness}>
            Criar negócio
          </button>
        </section>
      ) : (
        <CurrentPlan state={state} actions={actions} />
      )}
      {showUndo && (
        <section id="billingChangeActions">
          <button
            id="billingUndoPlanChange"
            type="button"
            class={pz.secondary}
            onClick={(event) => actions.undoPlanChange(event.currentTarget)}
          >
            Desfazer troca agendada
          </button>
        </section>
      )}
      {data?.review && (
        <section id="billingReview" class={pz.notice} role="status">
          Há uma alteração de cobrança em análise. Veja em faturas e pagamentos ou fale com o
          suporte.
        </section>
      )}
      {data?.migration && (
        <Migration migration={data.migration} canManage={canManage} actions={actions} />
      )}
      {data && <Quota data={data} />}
      <section id="plano" class="flex flex-col gap-4 pt-2" aria-label="Planos disponíveis">
        <fieldset
          class="pz-segmented m-0 mx-auto w-full max-w-[15rem] border-0"
          aria-label="Frequência de cobrança"
        >
          {(
            [
              ['yearly', 'Anual'],
              ['monthly', 'Mensal'],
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
            </label>
          ))}
        </fieldset>
        <div
          id="planOffers"
          data-cycle={cycle}
          class="grid grid-cols-1 gap-4 md:grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))]"
        >
          {state.cards.map((card) => (
            <PlanOfferCard key={card.tier} card={card} state={state} actions={actions} />
          ))}
        </div>
        <p id="billingAvailability" class={`${pz.hint} empty:hidden`} role="status">
          {availability(state)}
        </p>
        <p class={pz.hint}>
          O que sobrar não passa para o mês seguinte. Se trocar de plano, o que já usou continua
          contando.
        </p>
      </section>
      <BillingDialogs />
    </>
  );
}
