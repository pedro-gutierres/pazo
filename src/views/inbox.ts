import { teamEntryTab } from '../shared/team-roles';
import type { PlanOffer } from '../billing';
import { PLANS } from '../billing';
import { safeJsonForScript } from '../shared/http';
import type { PortalContextSummary } from '../shared/types';
import { assetPath } from './assets';
import { planFeatures } from './plan-cards';

export function inboxHtml(
  offers?: Record<string, PlanOffer>,
  userSlug?: string,
  workspaceSlug?: string,
  userName?: string,
  portal?: PortalContextSummary,
) {
  const effectivePortal: PortalContextSummary = portal ?? { kind: 'main' };
  const initialTitle =
    effectivePortal.kind === 'team' && teamEntryTab(effectivePortal.teamRole) === 'conversas'
      ? 'Conversas'
      : workspaceSlug
        ? 'Início'
        : 'Meus negócios';
  const billingOffers = Object.entries(offers ?? PLANS).map(([tier, plan]) => ({
    tier,
    name: plan.name,
    yearly: Number((plan.yearly / 1200).toFixed(2)),
    monthly: plan.monthly / 100,
    features: planFeatures(tier, plan),
  }));
  const contextPayload = safeJsonForScript({
    userSlug: userSlug || '',
    workspaceSlug: workspaceSlug || '',
    userName: userName || '',
    portal: effectivePortal,
    billingOffers,
  });
  return `<!DOCTYPE html>
<html lang="pt-BR" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, interactive-widget=resizes-content">
  <title>${initialTitle} | Pazo</title>
  <script id="pazo-context" type="application/json">${contextPayload}</script>
  <script src="${assetPath('js/theme-init.js')}"></script>
  <link rel="icon" type="image/svg+xml" href="/brand/pazo-icon-logo.svg">
  <link rel="stylesheet" href="${assetPath('css/tailwind.css')}">
</head>
<body class="pz-dashboard${workspaceSlug ? '' : ' pz-account-level'} h-dvh flex flex-col overflow-hidden">
  <div id="dashboardRoot" class="contents"></div>
  <script type="module" src="${assetPath('js/inbox/dashboard.js')}"></script>
</body>
</html>`;
}

export const INBOX_HTML = inboxHtml();
