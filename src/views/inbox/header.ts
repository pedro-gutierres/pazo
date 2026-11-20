import { accountOverviewPath, channelNames, channelTab } from '../../dashboard-navigation';
import type { SupportedChannel } from '../../channels';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function channelMenu(channel: SupportedChannel, hasWorkspace: boolean) {
  const name = channelNames[channel];
  const adminHidden = hasWorkspace ? ' hidden' : '';
  return `
  <div data-nav-channel="${channel}"${adminHidden}>
    <button id="${channel}MenuToggle" type="button" class="pazo-nav-item pazo-nav-group-toggle" aria-label="${name}" title="${name}" aria-expanded="false" aria-controls="${channel}Submenu" onclick="toggleChannelMenu('${channel}')">
      <i class="fa-brands fa-${channel}" aria-hidden="true"></i><span>${name}</span><i class="fa-solid fa-chevron-down pazo-nav-chevron" aria-hidden="true"></i>
    </button>
    <div id="${channel}Submenu" class="pazo-nav-submenu" hidden>
      <button type="button" class="pazo-nav-item pazo-nav-subitem" data-nav-tab="${channelTab(channel,'parametros')}" data-channel-admin${adminHidden} aria-label="Parâmetros do ${name}" onclick="selectNavigationTab('${channelTab(channel,'parametros')}')">Parâmetros</button>
      <button type="button" class="pazo-nav-item pazo-nav-subitem" data-nav-tab="${channelTab(channel,'conexao')}" data-channel-admin${adminHidden} aria-label="Conexão do ${name}" onclick="selectNavigationTab('${channelTab(channel,'conexao')}')">Conexão</button>
    </div>
  </div>`;
}

export function inboxHeaderHtml(userSlug: string | undefined, hasWorkspace: boolean, initialTitle: string): string {
  const current = ' aria-current="page"';
  const workspaceHidden = hasWorkspace ? ' hidden' : '';
  const brandHref = accountOverviewPath(userSlug);
  return `
<button class="pazo-nav-backdrop" onclick="closeVerticalMenu()" aria-label="Fechar navegação" tabindex="-1"></button>
<aside id="verticalMenuContainer" class="pazo-sidebar" aria-label="Navegação do Pazo">
  <a href="${brandHref}" class="pazo-brand" aria-label="Pazo, Visão geral"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a>
  <button type="button" class="pazo-nav-item" data-nav-tab="overview"${hasWorkspace ? '' : current} aria-label="Visão geral" title="Visão geral" onclick="selectNavigationTab('overview')"><i class="fa-solid fa-table-cells-large" aria-hidden="true"></i><span>Visão geral</span></button>
  <div class="pazo-nav-divider" role="separator"></div>

  <!-- Seletor interativo de Negócio no Menu Lateral -->
  <div id="sidebarWorkspaceWrapper" class="pazo-sidebar-ws-wrapper relative mb-3">
    <button id="sidebarWorkspaceBtn" type="button" class="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left bg-neutral-100 hover:bg-neutral-200/80 dark:bg-neutral-800/80 dark:hover:bg-neutral-800 border border-neutral-200/70 dark:border-neutral-700/60 transition group cursor-pointer" onclick="toggleWorkspaceDropdown(event)" aria-haspopup="true" aria-expanded="false" aria-controls="sidebarWorkspaceDropdown" title="Seletor de Negócio">
      <span id="sidebarWsIcon" class="w-7 h-7 flex items-center justify-center text-xs shrink-0 text-neutral-700 dark:text-neutral-200 font-bold" aria-hidden="true">
        <i class="fa-solid fa-layer-group"></i>
      </span>
      <span id="sidebarWsLabel" class="min-w-0 flex-1 text-xs font-bold text-neutral-900 dark:text-white truncate">Selecione um negócio</span>
      <i id="sidebarWsChevron" class="fa-solid fa-chevron-down text-[10px] text-neutral-400 group-hover:text-neutral-600 dark:group-hover:text-neutral-200 transition-transform shrink-0" aria-hidden="true"></i>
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
    <button type="button" class="pazo-nav-item" data-nav-tab="painel"${hasWorkspace ? current : ''} aria-label="Atendimento IA" title="Atendimento IA" onclick="selectNavigationTab('painel')"><i class="fa-solid fa-house" aria-hidden="true"></i><span>Atendimento IA</span></button>
    <button type="button" class="pazo-nav-item" data-nav-tab="conversas" aria-label="Conversas" title="Conversas" onclick="selectNavigationTab('conversas')"><i class="fa-regular fa-comments" aria-hidden="true"></i><span>Conversas</span></button>
    ${channelMenu('whatsapp',hasWorkspace)}
    ${channelMenu('instagram',hasWorkspace)}
    <button class="pazo-nav-item" data-nav-tab="attendance-base"${workspaceHidden} aria-label="Base de Atendimento" title="Base de Atendimento" onclick="selectNavigationTab('attendance-base')"><i class="fa-solid fa-book-open" aria-hidden="true"></i><span>Base de Atendimento</span></button>
    <button class="pazo-nav-item" data-nav-tab="offers"${workspaceHidden} aria-label="Ofertas/Produtos" title="Ofertas/Produtos" onclick="selectNavigationTab('offers')"><i class="fa-solid fa-tags" aria-hidden="true"></i><span>Ofertas/Produtos</span></button>
    <button class="pazo-nav-item" data-nav-tab="agenda"${workspaceHidden} aria-label="Agenda" title="Agenda" onclick="selectNavigationTab('agenda')"><i class="fa-regular fa-calendar" aria-hidden="true"></i><span>Agenda</span></button>
    <button class="pazo-nav-item" data-nav-tab="crm"${workspaceHidden} aria-label="Funil" title="Funil" onclick="selectNavigationTab('crm')"><i class="fa-solid fa-filter" aria-hidden="true"></i><span>Funil</span></button>
    <button class="pazo-nav-item" data-nav-tab="followup"${workspaceHidden} aria-label="Follow-up" title="Follow-up" onclick="selectNavigationTab('followup')"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>Follow-up</span></button>
    <button class="pazo-nav-item" data-nav-tab="reports"${workspaceHidden} aria-label="Relatórios" title="Relatórios" onclick="selectNavigationTab('reports')"><i class="fa-regular fa-file-lines" aria-hidden="true"></i><span>Relatórios</span></button>
    <button class="pazo-nav-item" data-nav-tab="tracking"${workspaceHidden} aria-label="Tráfego &amp; Integrações" title="Tráfego &amp; Integrações" onclick="selectNavigationTab('tracking')"><i class="fa-solid fa-chart-line" aria-hidden="true"></i><span>Tráfego &amp; Integrações</span></button>
    <button id="workspaceSettingsIconBtn" type="button" class="pazo-nav-item" data-nav-tab="workspace-settings"${workspaceHidden} aria-label="Configurações do negócio" title="Configurações do negócio" onclick="selectNavigationTab('workspace-settings')"><i class="fa-solid fa-gear" aria-hidden="true"></i><span>Configurações do negócio</span></button>
  </nav>
  <p id="onboardingRefreshNotice" class="hidden pazo-field-hint" role="status" aria-live="polite"></p>
  <div class="hidden"><div id="topClinicNameBadge">Meu negócio</div><div id="businessSubtitle">Seu espaço no Pazo</div></div>
  <nav id="sidebarSupportNavigation" class="pazo-sidebar-support" aria-label="Ajuda">
    <div class="pazo-nav-divider" role="separator"></div>
    <button type="button" class="pazo-nav-item" data-nav-tab="support" aria-label="Suporte" title="Suporte" onclick="selectNavigationTab('support')"><i class="fa-solid fa-headset" aria-hidden="true"></i><span>Suporte</span></button>
  </nav>
  <div class="pazo-sidebar-footer">
    <button id="sidebarCollapseTrigger" type="button" class="pazo-icon-button pazo-sidebar-collapse" onclick="toggleSidebarCollapse()" aria-label="Recolher menu" aria-expanded="true" aria-controls="verticalMenuDropdown sidebarSupportNavigation" title="Recolher menu"><span class="pazo-sidebar-mode-icon" aria-hidden="true"></span></button>
  </div>
  <div class="pazo-topbar-title"><button id="verticalMenuTrigger" class="pazo-icon-button pazo-menu-toggle" onclick="toggleVerticalMenu(event)" aria-label="Abrir navegação" aria-expanded="false" aria-controls="verticalMenuContainer"><i class="fa-solid fa-bars" aria-hidden="true"></i></button><span id="selectedMenuLabel" class="pazo-page-title" aria-hidden="true">${initialTitle}</span></div>
</aside>
<div id="accountQuickMenu" class="pazo-account-menu hidden" aria-label="Opções da conta"><button data-nav-tab="account" onclick="accountMenuNavigate('account')"><i class="fa-regular fa-user" aria-hidden="true"></i><span>Conta</span></button><button data-nav-tab="plan" hidden onclick="accountMenuNavigate('plan')"><i class="fa-regular fa-credit-card" aria-hidden="true"></i><span>Plano</span></button><button onclick="toggleTheme();updateAccountThemeLabel()"><i id="themeIcon" class="fa-solid fa-moon" aria-hidden="true"></i><span id="accountThemeLabel">Modo escuro</span></button><button onclick="closeAccountMenu();handleLogout()"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i><span>Sair</span></button></div>
`;
}

export function inboxAccountActionsHtml(userName: string | undefined, hasWorkspace: boolean): string {
  const safeName = userName ? escapeHtml(userName) : "";
  const initialBadge = userName ? escapeHtml(userName.trim().split(/\s+/).slice(0, 2).join(" ").toLocaleUpperCase("pt-BR")) : "";
  return `
  <div class="pazo-header-account">
    <button id="notificationsTrigger" type="button" class="pazo-icon-button pazo-header-popover-trigger" data-header-popover aria-label="Notificações" title="Notificações" aria-expanded="false" aria-controls="notificationsPopover"><i class="fa-regular fa-bell" aria-hidden="true"></i></button>
    <section id="notificationsPopover" class="pazo-header-popover" aria-labelledby="notificationsTitle" hidden>
      <h2 id="notificationsTitle">Notificações</h2>
      <p>Nenhuma notificação no momento.</p>
    </section>
    <button id="connectionStatusTrigger" type="button" class="pazo-icon-button pazo-header-popover-trigger" data-header-popover aria-label="Status das conexões" title="Status das conexões" aria-expanded="false" aria-controls="connectionStatusPopover">
      <i class="fa-solid fa-link" aria-hidden="true"></i><span id="connectionStatusNeutral" class="pazo-connection-neutral" aria-hidden="true"${hasWorkspace ? ' hidden' : ''}></span>
    </button>
    <section id="connectionStatusPopover" class="pazo-header-popover" aria-labelledby="connectionStatusTitle" hidden>
      <h2 id="connectionStatusTitle">Status das conexões</h2>
      <p id="connectionStatusMessage" role="status">${hasWorkspace ? 'Verificando conexões…' : 'Selecione um negócio para ver as conexões.'}</p>
      <div id="connectionStatusChannels" hidden>
        ${(['whatsapp','instagram'] as const).map(channel => `
        <button type="button" class="pazo-connection-row" data-connection-channel="${channel}" disabled>
          <i class="fa-brands fa-${channel}" aria-hidden="true"></i><span>${channelNames[channel]}</span>
          <i class="pazo-connection-state" aria-hidden="true"></i><span class="pazo-sr-only" data-connection-label></span>
        </button>`).join('')}
      </div>
    </section>
    <button id="accountMenuTrigger" type="button" class="pazo-icon-button" onclick="toggleAccountMenu()" aria-label="Conta e opções" aria-haspopup="true" aria-expanded="false" aria-controls="accountQuickMenu"><span class="pazo-account-icon"><i class="fa-regular fa-user" aria-hidden="true"></i></span><span id="headerAccountName" class="pazo-account-name">${initialBadge}</span></button>
    <div class="hidden"><div class="pazo-user-details"><p class="pazo-field-hint">Titular da Conta (Pessoa Física)</p><div id="topUserName" class="pazo-user-name">${safeName}</div><div id="topUserEmail" class="pazo-user-email"></div></div><button onclick="handleLogout()" class="pazo-icon-button" title="Sair da conta" aria-label="Sair da conta"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i></button></div>
  </div>
`;
}
