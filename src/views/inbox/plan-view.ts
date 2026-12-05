import { type PlanOffer, PLANS } from '../../billing/plans';
import { escapeHtml } from '../../shared/http';
import { planFeatures } from '../plan-cards';

export function inboxPlanView(offers?: Record<string, PlanOffer>) {
  const cards = Object.entries(offers ?? PLANS).map(([tier, plan]) => ({
    tier,
    name: plan.name,
    yearly: Number((plan.yearly / 1200).toFixed(2)),
    monthly: plan.monthly / 100,
    features: planFeatures(tier, plan),
  }));
  return `<main id="viewPlan" class="hidden flex-1 overflow-y-auto relative">
    <div id="billingRoot" data-offers="${escapeHtml(JSON.stringify(cards))}" class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-6xl flex-col gap-4"></div>
  </main>`;
}
