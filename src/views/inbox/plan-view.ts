import { type PlanOffer, PLANS } from '../../billing/plans';
import { escapeHtml } from '../../shared/http';
import { planFeatures } from '../plan-cards';
import { pz } from './pz-classes';

// Os cartões do painel seguem a identidade nova; a página pública usa planCards (src/views/plan-cards.ts).
// src/client/billing/overview.ts mostra o selo e as ações pelos atributos `data-plan-badge` e `data-plan-actions`.
function inboxPlanCards(offers: Record<string, PlanOffer> | typeof PLANS) {
  return `<div id="planOffers" data-cycle="yearly" class="grid grid-cols-1 gap-4 md:grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))]">${Object.entries(
    offers,
  )
    .map(([tier, plan]) => {
      const name = escapeHtml(plan.name);
      const id = escapeHtml(tier);
      const annual = Number((plan.yearly / 1200).toFixed(2));
      const featured = tier === 'pro';
      const price =
        tier === 'free'
          ? `<p class="m-0 text-[2rem] font-semibold leading-none tracking-tight text-pz-ink">Grátis</p><p class="m-0 min-h-5 text-[13px] text-pz-muted">Sem cobrança.</p>`
          : `<p class="m-0 flex items-baseline gap-1.5 text-pz-ink"><span class="text-sm font-medium">R$</span><b class="text-[2rem] font-semibold leading-none tracking-tight tabular-nums" data-yearly="${annual}" data-monthly="${plan.monthly / 100}" data-value="${annual}">${annual.toLocaleString('pt-BR')}</b><span class="text-[13px] text-pz-muted">/ mês<span data-plan-cycle="yearly"> no anual</span></span></p>
        <p class="m-0 min-h-5 text-[13px] text-pz-muted" data-plan-cycle="monthly">Cobrança mensal</p>`;
      return `<article class="flex min-w-0 flex-col gap-4 rounded-xl border bg-pz-panel p-5 ${featured ? 'border-pz-primary ring-1 ring-pz-primary' : 'border-pz-line'}" data-plan="${id}" aria-labelledby="plan-${id}">
      <div class="flex items-center justify-between gap-2">
        <h3 id="plan-${id}" class="m-0 text-base font-semibold text-pz-ink">Plano ${name}</h3>
        <span id="plan-${id}-badge" data-plan-badge class="hidden inline-flex h-[22px] items-center rounded bg-pz-soft px-2 text-xs font-medium text-pz-ink">Plano atual</span>
      </div>
      <div class="flex flex-col gap-1.5">${price}</div>
      <ul class="m-0 flex flex-1 list-none flex-col gap-2 border-t border-pz-line p-0 pt-4 text-[13px] text-pz-ink">${planFeatures(
        tier,
        plan,
      )
        .map(
          (feature) =>
            `<li class="flex gap-2"><span aria-hidden="true" class="mt-1.5 h-1.5 w-1.5 shrink-0 rotate-45 rounded-[1px] bg-pz-muted"></span><span>${feature}</span></li>`,
        )
        .join('')}</ul>
      <div id="checkout-${id}" data-plan-actions class="grid">
        <button type="button" disabled data-plan-action="checkout" class="${featured ? pz.primary : pz.secondary} min-h-11 w-full">${tier === 'free' ? 'Usar plano Free' : `Escolher plano ${name}`}</button>
      </div>
    </article>`;
    })
    .join('')}</div>`;
}

const textButton =
  'inline-flex min-h-9 items-center rounded-lg px-2 text-sm font-medium text-pz-ink underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const label = 'm-0 text-[13px] font-medium text-pz-muted';
const value = 'm-0 text-sm text-pz-ink';

export function inboxPlanView(offers?: Record<string, PlanOffer>) {
  return `
<main id="viewPlan" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-6xl flex-col gap-4">
  <h2 class="m-0 text-xl font-semibold text-pz-ink">Seu plano</h2>
  <section class="${pz.panel} grid grid-cols-1 items-start gap-4 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]" aria-label="Plano atual">
    <div class="flex flex-col gap-1"><p class="m-0 text-base font-semibold text-pz-ink" id="billingCurrentPlan">Plano atual</p><p id="billingValidity" class="${label}">Consultando...</p></div>
    <div id="billingNext" class="hidden flex flex-col gap-1"><p class="${label}" id="billingNextLabel"></p><p id="billingNextDetails" class="${value}" role="status"></p></div>
    <div id="billingPortalActions" class="hidden flex flex-wrap items-center gap-1">
      <button id="billingUpdatePaymentMethod" type="button" class="${textButton}">Alterar cartão</button>
      <button id="billingRenewalAction" type="button" class="${textButton} hidden"></button>
      <button id="billingPortal" type="button" class="${textButton}" disabled>Gerenciar cobrança na Stripe</button>
    </div>
  </section>
  <section id="billingChangeActions" class="hidden"><button id="billingUndoPlanChange" type="button" class="${pz.secondary}">Desfazer troca agendada</button></section>
  <section id="billingReview" class="${pz.notice} hidden" role="status">Há uma alteração de cobrança em análise. Confira os detalhes na Stripe ou fale com o suporte.</section>
  <section id="billingMigration" class="${pz.panel} hidden flex flex-col gap-2 p-5" aria-labelledby="billingMigrationTitle">
    <h3 id="billingMigrationTitle" class="m-0 text-base font-semibold text-pz-ink">Nova oferta na próxima renovação</h3><p id="billingMigrationDates" class="${label}"></p>
    <p id="billingMigrationOld" class="${value}"></p><p id="billingMigrationNew" class="${value}"></p>
    <div class="flex flex-wrap items-center gap-2 pt-1">
      <button id="billingMigrationAccept" class="${pz.primary} hidden" type="button">Aceitar nova oferta</button>
      <button id="billingMigrationPayment" class="${textButton} hidden" type="button">Atualizar meio de pagamento</button>
    </div>
  </section>
  <section id="billingQuota" class="${pz.panel} hidden flex flex-col gap-3 p-5" aria-labelledby="billingQuotaTitle">
    <div class="flex flex-col gap-1"><h3 id="billingQuotaTitle" class="m-0 text-base font-semibold text-pz-ink">Cotas de uso</h3><p id="billingQuotaReset" class="${label}"></p></div>
    <dl id="billingQuotaList" class="m-0 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3 [&>div]:rounded-lg [&>div]:border [&>div]:border-pz-line [&>div]:p-3 [&_dd]:m-0 [&_dd]:mt-1 [&_dd]:text-[13px] [&_dd]:tabular-nums [&_dd]:text-pz-muted [&_dt]:text-sm [&_dt]:font-medium [&_dt]:text-pz-ink"></dl>
  </section>
  <section id="plano" class="flex flex-col gap-4 pt-2" aria-label="Planos disponíveis">
    <fieldset class="pz-segmented m-0 mx-auto w-full max-w-[15rem] border-0" aria-label="Frequência de cobrança">
      <label class="pz-segment relative cursor-pointer has-[:checked]:bg-pz-panel has-[:checked]:text-pz-ink has-[:checked]:shadow-[0_1px_2px_rgb(0_0_0/0.08)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-pz-accent"><input type="radio" name="planCycle" value="yearly" checked class="absolute inset-0 m-0 cursor-pointer opacity-0"><span>Anual</span></label>
      <label class="pz-segment relative cursor-pointer has-[:checked]:bg-pz-panel has-[:checked]:text-pz-ink has-[:checked]:shadow-[0_1px_2px_rgb(0_0_0/0.08)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-pz-accent"><input type="radio" name="planCycle" value="monthly" class="absolute inset-0 m-0 cursor-pointer opacity-0"><span>Mensal</span></label>
    </fieldset>
    ${inboxPlanCards(offers ?? PLANS)}
    <p id="billingAvailability" class="${pz.hint} empty:hidden" role="status"></p>
    <p class="${pz.hint}">O saldo expira na reposição. Ao trocar de plano, o uso já registrado no ciclo conta no novo limite.</p>
  </section>
</div></main>`;
}
