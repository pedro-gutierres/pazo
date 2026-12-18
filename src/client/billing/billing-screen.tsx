import type { OfferMigration, PlanOffer } from '../../billing/billing-contract';
import { pz } from '../../shared/pz-classes';
import { CurrentPlan } from './billing-current';
import { PaymentsSection } from './billing-payments';
import { PlanPicker, PlansDialog } from './billing-plans';
import type { BillingScreenActions, BillingScreenState, Cycle } from './billing-types';
import { UsageSection } from './billing-usage';
import { BillingDialogs } from './dialogs';
import { planDate, planMetrics, planMoney, quotaAmount } from './format';

const value = 'm-0 text-sm text-pz-ink';

function availability(state: BillingScreenState) {
  const { data } = state;
  if (!data) return '';
  if (!data.enabled) return 'Não dá para pagar agora. Tente de novo mais tarde.';
  return data.environment === 'sandbox' ? 'Modo de teste: nenhuma cobrança é real.' : '';
}

function describeOffer(offer: PlanOffer, cycle: Cycle) {
  return (
    `${offer.name} · ${planMoney(offer[cycle])}${cycle === 'yearly' ? '/ano' : '/mês'}` +
    ` · ${planMetrics.map(([metric, name]) => `${name} ${quotaAmount(metric, offer[metric])}`).join(' · ')}` +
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
  const { source, target } = migration;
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
      <p id="billingMigrationDates" class={pz.hint}>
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

function Notice({
  id,
  text,
  action,
  onClick,
}: {
  id: string;
  text: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <section
      id={id}
      class={`${pz.panel} flex flex-wrap items-center justify-between gap-3 p-5`}
      role="status"
    >
      <p class={value}>{text}</p>
      <button type="button" class={pz.primary} onClick={onClick}>
        {action}
      </button>
    </section>
  );
}

/** Plano e cobrança: plano atual, uso do mês, cartões, faturas e a escolha de plano. */
export function BillingScreen({
  state,
  actions,
}: {
  state: BillingScreenState;
  actions: BillingScreenActions;
}) {
  const { data, canManage } = state;
  const free = data?.plan === 'free';
  return (
    <>
      <h2 class="sr-only">Seu plano</h2>
      {state.needsBusiness && (
        <Notice
          id="billingNeedsBusiness"
          text="Para escolher um plano, crie um negócio primeiro."
          action="Criar negócio"
          onClick={actions.createBusiness}
        />
      )}
      {state.failed && (
        <Notice
          id="billingFailed"
          text="Não consegui abrir seu plano agora."
          action="Tentar de novo"
          onClick={actions.reload}
        />
      )}
      {!data && !state.needsBusiness && !state.failed && (
        <div
          id="billingLoading"
          role="status"
          aria-label="Abrindo seu plano"
          class={`${pz.panel} flex flex-col gap-3 p-6`}
        >
          <span class="h-7 w-40 animate-pulse rounded bg-pz-soft motion-reduce:animate-none" />
          <span class="h-4 w-28 animate-pulse rounded bg-pz-soft motion-reduce:animate-none" />
        </div>
      )}
      {data && <CurrentPlan data={data} state={state} actions={actions} />}
      {data?.review && (
        <section id="billingReview" class={pz.notice} role="status">
          Há uma cobrança em análise. Veja nas faturas ou fale com o suporte.
        </section>
      )}
      {data?.migration && (
        <Migration migration={data.migration} canManage={canManage} actions={actions} />
      )}
      {data?.usage && <UsageSection usage={data.usage} manyBusinesses={state.manyBusinesses} />}
      {(free || state.needsBusiness) && <PlanPicker state={state} actions={actions} />}
      {data && <PaymentsSection state={state} actions={actions} />}
      <p id="billingAvailability" class={`${pz.hint} empty:hidden`} role="status">
        {availability(state)}
      </p>
      {data && !free && <PlansDialog data={data} state={state} actions={actions} />}
      <BillingDialogs />
    </>
  );
}
