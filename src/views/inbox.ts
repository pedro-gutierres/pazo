import { PAZO_STYLE_LINKS, PAZO_UI_SCRIPT } from './brand';
import { inboxPlanView } from './inbox/plan-view';
import type { PlanOffer } from '../billing/plans';
import type { PortalContextSummary } from '../shared/types';
import { INBOX_ACCOUNT_VIEW_HTML } from './inbox/account-view';
import { INBOX_TEAM_VIEW_HTML } from './inbox/team-view';
import { inboxAccountActionsHtml, inboxHeaderHtml } from './inbox/header';
import { INBOX_CHAT_VIEW_HTML } from './inbox/chat-view';
import { INBOX_AGENDA_VIEW_HTML } from './inbox/agenda-view';
import { INBOX_PROFESSIONALS_VIEW_HTML } from './inbox/professionals-view';
import {
  INBOX_INSTAGRAM_SETTINGS_VIEW_HTML,
  INBOX_SETTINGS_VIEW_HTML,
} from './inbox/settings-view';
import { INBOX_WORKSPACE_SETTINGS_VIEW_HTML } from './inbox/workspace-settings-view';
import { INBOX_OFFERS_VIEW_HTML } from './inbox/offers-view';
import { ACTIVATION_CHANNELS_HTML } from './inbox/activation-view';
import { INBOX_RULES_VIEW_HTML } from './inbox/rules-view';
import { INBOX_SUPPORT_PANEL_HTML } from './inbox/support-panel';
import { INBOX_MODALS_HTML } from './inbox/modals';
import { INBOX_TRACKING_VIEW_HTML } from './inbox/tracking-view';
import { CRM_VIEW_HTML, FOLLOWUP_VIEW_HTML } from './inbox/crm-view';

import { inboxOverviewViewHtml } from './inbox/overview-view';

const ASSET_VERSION = '118';

export function inboxHtml(
  offers?: Record<string, PlanOffer>,
  userSlug?: string,
  workspaceSlug?: string,
  userName?: string,
  portal?: PortalContextSummary,
) {
  const effectivePortal: PortalContextSummary = portal ?? { kind: 'main' };
  const hasWorkspace = Boolean(workspaceSlug);
  const initialTitle =
    effectivePortal.kind === 'team' && effectivePortal.teamRole === 'member'
      ? 'Conversas'
      : hasWorkspace
        ? 'Regras'
        : 'Visão geral';
  return `<!DOCTYPE html>
<html lang="pt-BR" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, interactive-widget=resizes-content">
  <title>${initialTitle} | Pazo</title>
  <script>
    window.__PAZO_CONTEXT__ = {
      userSlug: ${JSON.stringify(userSlug || '')},
      workspaceSlug: ${JSON.stringify(workspaceSlug || '')},
      userName: ${JSON.stringify(userName || '')},
      portal: ${JSON.stringify(effectivePortal)}
    };
    try{if(sessionStorage.getItem('pazo_entry_reveal')==='1'){if(!localStorage.getItem('pazo_theme'))localStorage.setItem('pazo_theme','light');document.documentElement.classList.toggle('dark',localStorage.getItem('pazo_theme')!=='light');if(!matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.classList.add('pazo-entry-pending');setTimeout(()=>{document.documentElement.classList.remove('pazo-entry-pending','pazo-entry-revealing');sessionStorage.removeItem('pazo_entry_reveal');},12000);}}catch{}
  </script>
  <link rel="stylesheet" href="/css/tailwind.css?v=10">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400..800&display=swap" rel="stylesheet">
  ${PAZO_STYLE_LINKS}
</head>
<body class="pazo-dashboard h-dvh flex flex-col overflow-hidden">
  <script>
    try {
      document.body.classList.toggle('pazo-sidebar-collapsed', localStorage.getItem('pazo_sidebar_mode') === 'dynamic');
    } catch {}
    try {
      const accountSlug = window.__PAZO_CONTEXT__.userSlug;
      if (accountSlug && sessionStorage.getItem('pazo_support_open:' + accountSlug) === '1') {
        document.body.classList.add('pazo-support-open');
      }
    } catch {}
  </script>
${inboxHeaderHtml(userSlug, hasWorkspace, initialTitle, effectivePortal)}
<div class="pazo-dashboard-layout">
<div class="pazo-dashboard-content">
  <header class="pazo-dashboard-page-header"><h1 id="dashboardPageHeader">${initialTitle}</h1>${inboxAccountActionsHtml(userName, hasWorkspace)}</header>

${INBOX_ACCOUNT_VIEW_HTML}
${INBOX_TEAM_VIEW_HTML}
${inboxPlanView(offers)}
${INBOX_CHAT_VIEW_HTML}
${INBOX_AGENDA_VIEW_HTML}
${INBOX_PROFESSIONALS_VIEW_HTML}
${INBOX_SETTINGS_VIEW_HTML}
${INBOX_INSTAGRAM_SETTINGS_VIEW_HTML}
${INBOX_WORKSPACE_SETTINGS_VIEW_HTML}
${INBOX_OFFERS_VIEW_HTML}
${INBOX_RULES_VIEW_HTML}
<main id="viewActivation" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">${ACTIVATION_CHANNELS_HTML}</div>
</main>
${INBOX_TRACKING_VIEW_HTML}
${CRM_VIEW_HTML}
${FOLLOWUP_VIEW_HTML}
${inboxOverviewViewHtml(hasWorkspace)}
<main id="viewUnavailable" class="hidden flex-1 overflow-y-auto p-4 lg:p-8" aria-labelledby="dashboardPageHeader">
  <div class="max-w-3xl mx-auto pazo-card">
    <p id="unavailableMessage" class="pazo-description" tabindex="-1">A página de Parâmetros foi removida.</p>
  </div>
</main>
</div>
${INBOX_SUPPORT_PANEL_HTML}
</div>
${INBOX_MODALS_HTML}
  ${PAZO_UI_SCRIPT}
  <!-- SCRIPTS MODULARES DA PLATAFORMA (Cloudflare Static Assets) -->
  <script src="/js/inbox/data.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/billing.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/onboarding.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/core.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/chat.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/professionals.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/agenda.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/training.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/catalog.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/rules.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/settings.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/support.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/simulation.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/tracking.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/crm.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/followup.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/overview.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/team.js?v=${ASSET_VERSION}"></script>
</body>
</html>
`;
}
export const INBOX_HTML = inboxHtml();
