import { channelNames, channelTab } from '../../dashboard-navigation';
import type { SupportedChannel } from '../../channels';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function channelMenu(channel: SupportedChannel, expanded = false) {
  const name = channelNames[channel];
  const label = channel === 'whatsapp' ? 'Whatsapp' : 'Instagram';
  return `
  <div data-nav-channel="${channel}" hidden>
    <button id="${channel}MenuToggle" type="button" class="pazo-nav-item pazo-nav-group-toggle" aria-label="${name}" title="${name}" aria-expanded="${expanded}" aria-controls="${channel}Submenu" onclick="toggleChannelMenu('${channel}')"><i class="fa-brands fa-${channel}" aria-hidden="true"></i><span>${name}</span><span id="menu${label}StatusDot" class="w-2.5 h-2.5 rounded-full bg-neutral-300 ml-auto" aria-hidden="true"></span><i class="fa-solid fa-chevron-down pazo-nav-chevron" aria-hidden="true"></i></button>
    <div id="${channel}Submenu" class="pazo-nav-submenu"${expanded ? '' : ' hidden'}>
      <button type="button" class="pazo-nav-item pazo-nav-subitem" data-nav-tab="${channelTab(channel,'conversas')}" aria-label="Conversas do ${name}" onclick="selectNavigationTab('${channelTab(channel,'conversas')}')">Conversas</button>
      <button type="button" class="pazo-nav-item pazo-nav-subitem" data-nav-tab="${channelTab(channel,'parametros')}" data-channel-admin hidden aria-label="Parâmetros do ${name}" onclick="selectNavigationTab('${channelTab(channel,'parametros')}')">Parâmetros</button>
      <button type="button" class="pazo-nav-item pazo-nav-subitem" data-nav-tab="${channelTab(channel,'conexao')}" data-channel-admin hidden aria-label="Conexão do ${name}" onclick="selectNavigationTab('${channelTab(channel,'conexao')}')">Conexão</button>
      ${channel === 'whatsapp' ? `<button type="button" class="pazo-nav-item pazo-nav-subitem" data-nav-tab="followup" hidden onclick="selectNavigationTab('followup')">Follow-up</button>` : ''}
    </div>
  </div>`;
}

export function inboxHeaderHtml(userName?: string, userSlug?: string, workspaceSlug?: string): string {
  const safeName = userName ? escapeHtml(userName) : "";
  const isMultiWorkspace = Boolean(userSlug);
  const initialTitle = isMultiWorkspace ? "Início" : "Conversas do WhatsApp";
  const homeAriaCurrent = isMultiWorkspace ? ' aria-current="page"' : "";
  const brandHref = userSlug ? (workspaceSlug ? `/${userSlug}/${workspaceSlug}` : `/${userSlug}/home`) : "/home";
  return `
<button class="pazo-nav-backdrop" onclick="closeVerticalMenu()" aria-label="Fechar navegação" tabindex="-1"></button>
<aside id="verticalMenuContainer" class="pazo-sidebar" aria-label="Navegação do Pazo">
  <a href="${brandHref}" onclick="selectNavigationTab('home'); return false;" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a>

  <!-- Seletor interativo de Negócio no Menu Lateral -->
  <div id="sidebarWorkspaceWrapper" class="pazo-sidebar-ws-wrapper relative mb-3">
    <button id="sidebarWorkspaceBtn" type="button" class="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left bg-neutral-100 hover:bg-neutral-200/80 dark:bg-neutral-800/80 dark:hover:bg-neutral-800 border border-neutral-200/70 dark:border-neutral-700/60 transition group cursor-pointer" onclick="toggleWorkspaceDropdown(event)" aria-haspopup="true" aria-expanded="false" aria-controls="sidebarWorkspaceDropdown" title="Seletor de Negócio">
      <div class="flex items-center gap-2.5 min-w-0">
        <span id="sidebarWsIcon" class="w-7 h-7 rounded-lg bg-neutral-200 dark:bg-neutral-700 flex items-center justify-center text-xs shrink-0 text-neutral-700 dark:text-neutral-200 font-bold">
          <i class="fa-solid fa-layer-group"></i>
        </span>
        <div class="min-w-0">
          <div id="sidebarWsLabel" class="text-xs font-bold text-neutral-900 dark:text-white truncate">Selecione um negócio</div>
        </div>
      </div>
      <i id="sidebarWsChevron" class="fa-solid fa-chevron-down text-[10px] text-neutral-400 group-hover:text-neutral-600 dark:group-hover:text-neutral-200 transition-transform shrink-0"></i>
    </button>

    <!-- Lista suspensa de Negócios acessíveis -->
    <div id="sidebarWorkspaceDropdown" class="hidden absolute left-0 right-0 top-full mt-1.5 z-50 bg-white dark:bg-[#1c1c1c] rounded-xl shadow-2xl border border-neutral-200 dark:border-neutral-700/80 overflow-hidden py-1.5 transition-all text-xs" style="max-height: 320px; overflow-y: auto;">
      <div class="px-3 py-1.5 text-[10px] font-bold text-neutral-400 uppercase tracking-wider border-b border-neutral-100 dark:border-neutral-800/60 mb-1">
        <span>Negócios</span>
      </div>
      <div id="sidebarWorkspacesList" class="space-y-0.5 px-1 py-0.5">
        <!-- Renderizado dinamicamente via JS -->
      </div>
      <div class="border-t border-neutral-100 dark:border-neutral-800/80 mt-1.5 pt-1.5 px-1">
        <button id="sidebarBtnCreateWorkspace" type="button" class="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 font-semibold transition" onclick="triggerCreateWorkspaceFromSidebar(event)">
          <i class="fa-solid fa-plus text-[var(--pazo-accent)] text-xs"></i>
          <span>Criar novo negócio</span>
        </button>
      </div>
    </div>
  </div>

  <nav id="verticalMenuDropdown" aria-label="Menu principal">
    <button class="pazo-nav-item" data-nav-tab="onboarding"${homeAriaCurrent} aria-label="Início" title="Início" onclick="selectNavigationTab('home')"><i class="fa-solid fa-house" aria-hidden="true"></i><span>Início</span></button>
    <button class="pazo-nav-item" data-nav-tab="agency" hidden onclick="selectNavigationTab('agency')"><i class="fa-solid fa-table-cells-large" aria-hidden="true"></i><span>Torre de Controle</span></button>
    ${channelMenu('whatsapp',!isMultiWorkspace)}
    ${channelMenu('instagram')}
    <button class="pazo-nav-item" data-nav-tab="attendance-base" hidden aria-label="Base de Atendimento" title="Base de Atendimento" onclick="selectNavigationTab('attendance-base')"><i class="fa-solid fa-book-open" aria-hidden="true"></i><span>Base de Atendimento</span></button>
    <button class="pazo-nav-item" data-nav-tab="agenda" hidden aria-label="Agenda" title="Agenda" onclick="selectNavigationTab('agenda')"><i class="fa-regular fa-calendar" aria-hidden="true"></i><span>Agenda</span></button>
    <button class="pazo-nav-item" data-nav-tab="crm" hidden aria-label="Funil" title="Funil" onclick="selectNavigationTab('crm')"><i class="fa-solid fa-filter" aria-hidden="true"></i><span>Funil</span></button>
    <button class="pazo-nav-item" data-nav-tab="reports" hidden onclick="selectNavigationTab('reports')"><i class="fa-regular fa-file-lines" aria-hidden="true"></i><span>Relatórios</span></button>
    <button class="pazo-nav-item" data-nav-tab="tracking" hidden aria-label="Tráfego &amp; Integrações" title="Tráfego &amp; Integrações" onclick="selectNavigationTab('tracking')"><i class="fa-solid fa-chart-line" aria-hidden="true"></i><span>Tráfego &amp; Integrações</span></button>
  </nav>
  <p id="onboardingRefreshNotice" class="hidden pazo-field-hint" role="status" aria-live="polite"></p>
  <div class="hidden"><div id="topClinicNameBadge">Meu negócio</div><div id="businessSubtitle">Seu espaço no Pazo</div></div>
  <nav id="sidebarSupportNavigation" class="pazo-sidebar-support flex items-center justify-between gap-1" aria-label="Ajuda e Negócio">
    <button type="button" class="pazo-nav-item flex-1" data-nav-tab="support" aria-label="Suporte" title="Suporte" onclick="selectNavigationTab('support')"><i class="fa-solid fa-headset" aria-hidden="true"></i><span>Suporte</span></button>
    <button id="workspaceSettingsIconBtn" type="button" class="pazo-icon-button pazo-sidebar-gear hidden p-2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white rounded-xl transition" aria-label="Configurações do Negócio" title="Configurações do Negócio" onclick="selectNavigationTab('workspace-settings')"><i class="fa-solid fa-gear" aria-hidden="true"></i></button>
  </nav>
  <div class="pazo-sidebar-footer">
    <button id="sidebarCollapseTrigger" type="button" class="pazo-icon-button pazo-sidebar-collapse" onclick="toggleSidebarCollapse()" aria-label="Recolher menu" aria-expanded="true" aria-controls="verticalMenuDropdown sidebarSupportNavigation" title="Recolher menu"><span class="pazo-sidebar-mode-icon" aria-hidden="true"></span></button>
  </div>
  <div class="pazo-topbar-title"><button id="verticalMenuTrigger" class="pazo-icon-button pazo-menu-toggle" onclick="toggleVerticalMenu(event)" aria-label="Abrir navegação" aria-expanded="false" aria-controls="verticalMenuContainer"><i class="fa-solid fa-bars" aria-hidden="true"></i></button><span id="selectedMenuIcon" hidden></span><h1 id="selectedMenuLabel" class="pazo-page-title">${initialTitle}</h1></div>
</aside>
<div id="accountQuickMenu" class="pazo-account-menu hidden" aria-label="Opções da conta"><button data-nav-tab="account" onclick="accountMenuNavigate('account')"><i class="fa-regular fa-user" aria-hidden="true"></i><span>Conta</span></button><button data-nav-tab="plan" hidden onclick="accountMenuNavigate('plan')"><i class="fa-regular fa-credit-card" aria-hidden="true"></i><span>Plano</span></button><button onclick="toggleTheme();updateAccountThemeLabel()"><i id="themeIcon" class="fa-solid fa-moon" aria-hidden="true"></i><span id="accountThemeLabel">Modo escuro</span></button><button onclick="closeAccountMenu();handleLogout()"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i><span>Sair</span></button></div>
`;
}

export function inboxAccountActionsHtml(userName?: string): string {
  const safeName = userName ? escapeHtml(userName) : "";
  const initialBadge = userName ? escapeHtml(userName.trim().split(/\s+/).slice(0, 2).join(" ").toLocaleUpperCase("pt-BR")) : "";
  return `
<div class="pazo-header-account"><button id="accountMenuTrigger" type="button" class="pazo-icon-button" onclick="toggleAccountMenu()" aria-label="Conta e opções" aria-haspopup="true" aria-expanded="false" aria-controls="accountQuickMenu"><span class="pazo-account-icon"><i class="fa-regular fa-user" aria-hidden="true"></i></span><span id="headerAccountName" class="pazo-account-name">${initialBadge}</span></button>
    <div class="hidden"><div class="pazo-user-details"><p class="pazo-field-hint">Titular da Conta (Pessoa Física)</p><div id="topUserName" class="pazo-user-name">${safeName}</div><div id="topUserEmail" class="pazo-user-email"></div></div><button onclick="handleLogout()" class="pazo-icon-button" title="Sair da conta" aria-label="Sair da conta"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i></button></div>
  </div>
`;
}

export const INBOX_HEADER_HTML = inboxHeaderHtml();
export const INBOX_ACCOUNT_ACTIONS_HTML = inboxAccountActionsHtml();
