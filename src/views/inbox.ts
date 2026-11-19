import { PAZO_STYLE_LINKS } from "./brand";
import { inboxPlanView } from "./inbox/plan-view";
import type { PlanOffer } from "../plans";
import { INBOX_ACCOUNT_VIEW_HTML } from "./inbox/account-view";
import { inboxHomeViewHtml } from "./inbox/home-view";
import { inboxAccountActionsHtml, inboxHeaderHtml } from "./inbox/header";
import { inboxChatViewHtml } from "./inbox/chat-view";
import { INBOX_AGENDA_VIEW_HTML } from "./inbox/agenda-view";
import { INBOX_TRAINING_VIEW_HTML } from "./inbox/training-view";
import { INBOX_SETTINGS_VIEW_HTML } from "./inbox/settings-view";
import { INBOX_WORKSPACE_SETTINGS_VIEW_HTML } from "./inbox/workspace-settings-view";
import { INBOX_SUPPORT_VIEW_HTML } from "./inbox/support-view";
import { INBOX_MODALS_HTML } from "./inbox/modals";

const ASSET_VERSION = "53";

export function inboxHtml(offers?: Record<string, PlanOffer>, userSlug?: string, workspaceSlug?: string, userName?: string) {
  const isMultiWorkspace = Boolean(userSlug);
  const initialTitle = isMultiWorkspace ? "Início" : "Conversas do WhatsApp";
  return `<!DOCTYPE html>
<html lang="pt-BR" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Seu atendimento | Pazo</title>
  <script>
    window.__PAZO_CONTEXT__ = {
      userSlug: ${JSON.stringify(userSlug || "")},
      workspaceSlug: ${JSON.stringify(workspaceSlug || "")},
      userName: ${JSON.stringify(userName || "")}
    };
    try{if(sessionStorage.getItem('pazo_entry_reveal')==='1'){if(!localStorage.getItem('pazo_theme'))localStorage.setItem('pazo_theme','light');document.documentElement.classList.toggle('dark',localStorage.getItem('pazo_theme')!=='light');if(!matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.classList.add('pazo-entry-pending');setTimeout(()=>{document.documentElement.classList.remove('pazo-entry-pending','pazo-entry-revealing');sessionStorage.removeItem('pazo_entry_reveal');},12000);}}catch{}
  </script>
  <link rel="stylesheet" href="/css/tailwind.css?v=1">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
  ${PAZO_STYLE_LINKS}
</head>
<body class="pazo-dashboard h-screen flex flex-col overflow-hidden">
${inboxHeaderHtml(userName, userSlug, workspaceSlug)}
  <header class="pazo-dashboard-page-header"><h1 id="dashboardPageHeader">${initialTitle}</h1>${inboxAccountActionsHtml(userName)}</header>

  <!-- BANNER GLOBAL DE TRIAL EXPIRADO OU LIMITE ATINGIDO -->
  <div id="globalTrialExpiredBanner" class="hidden px-4 py-2.5 text-xs shadow-md shrink-0 flex items-center justify-between z-20 transition-all">
    <div class="flex items-center gap-2.5 max-w-4xl">
      <i class="fa-solid fa-triangle-exclamation text-base animate-pulse"></i>
      <div>
        <span class="font-extrabold" id="trialExpiredTitle">Período de testes ou cota de 100 mensagens atingida!</span>
        <span class="opacity-90 block sm:inline sm:ml-1" id="trialExpiredSubtitle">
          O atendimento real está pausado. Seu histórico continua disponível.
        </span>
      </div>
    </div>
    <a href="#plano" onclick="selectNavigationTab('plan');return false" id="btnTrialUpgrade"
       class="px-3.5 py-1.5 rounded-xl bg-white text-rose-700 hover:bg-neutral-100 font-bold text-xs shadow-sm transition whitespace-nowrap flex items-center gap-1.5 ml-3">
      <i class="fa-solid fa-crown text-amber-500"></i>
      <span>Ver plano</span>
    </a>
  </div>

${INBOX_ACCOUNT_VIEW_HTML}
${inboxHomeViewHtml(!isMultiWorkspace, Boolean(workspaceSlug))}
${inboxPlanView(offers)}
${inboxChatViewHtml(isMultiWorkspace)}
${INBOX_AGENDA_VIEW_HTML}
${INBOX_TRAINING_VIEW_HTML}
${INBOX_SETTINGS_VIEW_HTML}
${INBOX_WORKSPACE_SETTINGS_VIEW_HTML}
${INBOX_SUPPORT_VIEW_HTML}
${INBOX_MODALS_HTML}
  <script src="/js/ui.js?v=5"></script>
  <!-- SCRIPTS MODULARES DA PLATAFORMA (Cloudflare Static Assets) -->
  <script src="/js/inbox/data.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/billing.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/onboarding.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/core.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/chat.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/professionals.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/agenda.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/training.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/settings.js?v=${ASSET_VERSION}"></script>
  <script src="/js/inbox/support.js?v=${ASSET_VERSION}"></script>
</body>
</html>
`;
}
export const INBOX_HTML = inboxHtml();
