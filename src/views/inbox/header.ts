export const INBOX_HEADER_HTML = `
<button class="pazo-nav-backdrop" onclick="closeVerticalMenu()" aria-label="Fechar navegação" tabindex="-1"></button>
<aside id="verticalMenuContainer" class="pazo-sidebar" aria-label="Navegação do Pazo">
  <a href="/inbox" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a>
  <nav id="verticalMenuDropdown" aria-label="Menu principal">
    <button class="pazo-nav-item" data-nav-tab="onboarding" aria-label="Início" title="Início" onclick="selectNavigationTab('onboarding')"><i class="fa-solid fa-house" aria-hidden="true"></i><span>Início</span></button>
    <p class="pazo-nav-label">Atendimento</p>
    <button class="pazo-nav-item" data-nav-tab="chat" aria-label="Conversas" title="Conversas" onclick="selectNavigationTab('chat')"><i class="fa-regular fa-comments" aria-hidden="true"></i><span>Conversas</span></button>
    <button class="pazo-nav-item" data-nav-tab="agenda" aria-label="Agenda" title="Agenda" onclick="selectNavigationTab('agenda')"><i class="fa-regular fa-calendar" aria-hidden="true"></i><span>Agenda</span></button>
    <p class="pazo-nav-label pazo-nav-settings-label">Configurações</p>
    <button class="pazo-nav-item" data-nav-tab="config" aria-label="Parâmetros de atendimento" title="Parâmetros de atendimento" onclick="selectNavigationTab('config')"><i class="fa-solid fa-sliders" aria-hidden="true"></i><span>Parâmetros de atendimento</span></button>
    <button class="pazo-nav-item" data-nav-tab="settings" aria-label="Seu número" title="Seu número" onclick="selectNavigationTab('settings')"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i><span>Seu número</span><span id="menuWhatsappStatusDot" class="w-2.5 h-2.5 rounded-full bg-neutral-300 ml-auto" title="Verificando conexão"></span></button>
  </nav>
  <p id="onboardingRefreshNotice" class="hidden pazo-field-hint" role="status" aria-live="polite"></p>
  <div class="hidden"><div id="topClinicNameBadge">Meu negócio</div><div id="businessSubtitle">Seu espaço no Pazo</div></div>
  <nav id="sidebarSupportNavigation" class="pazo-sidebar-support flex items-center justify-between gap-1" aria-label="Ajuda e Workspace">
    <button type="button" class="pazo-nav-item flex-1" data-nav-tab="support" aria-label="Suporte" title="Suporte" onclick="selectNavigationTab('support')"><i class="fa-solid fa-headset" aria-hidden="true"></i><span>Suporte</span></button>
    <button id="workspaceSettingsIconBtn" type="button" class="pazo-icon-button pazo-sidebar-gear hidden p-2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white rounded-xl transition" aria-label="Configurações do Workspace" title="Configurações do Workspace" onclick="selectNavigationTab('workspace-settings')"><i class="fa-solid fa-gear" aria-hidden="true"></i></button>
  </nav>
  <div class="pazo-sidebar-footer">
    <button id="sidebarCollapseTrigger" type="button" class="pazo-icon-button pazo-sidebar-collapse" onclick="toggleSidebarCollapse()" aria-label="Recolher menu" aria-expanded="true" aria-controls="verticalMenuDropdown sidebarSupportNavigation" title="Recolher menu"><span class="pazo-sidebar-mode-icon" aria-hidden="true"></span></button>
  </div>
  <div class="pazo-topbar-title"><button id="verticalMenuTrigger" class="pazo-icon-button pazo-menu-toggle" onclick="toggleVerticalMenu(event)" aria-label="Abrir navegação" aria-expanded="false" aria-controls="verticalMenuContainer"><i class="fa-solid fa-bars" aria-hidden="true"></i></button><span id="selectedMenuIcon" hidden></span><h1 id="selectedMenuLabel" class="pazo-page-title">Conversas</h1></div>
</aside>
<div id="accountQuickMenu" class="pazo-account-menu hidden" aria-label="Opções da conta"><a id="accountHomeLink" href="/home" class="flex items-center gap-2 px-3 py-2 text-xs rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800"><i class="fa-solid fa-cubes" aria-hidden="true"></i><span>Workspaces</span></a><button data-nav-tab="account" onclick="accountMenuNavigate('account')"><i class="fa-regular fa-user" aria-hidden="true"></i><span>Conta</span></button><button data-nav-tab="plan" onclick="accountMenuNavigate('plan')"><i class="fa-regular fa-credit-card" aria-hidden="true"></i><span>Plano</span></button><button onclick="toggleTheme();updateAccountThemeLabel()"><i id="themeIcon" class="fa-solid fa-moon" aria-hidden="true"></i><span id="accountThemeLabel">Modo escuro</span></button><button onclick="closeAccountMenu();handleLogout()"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i><span>Sair</span></button></div>
`;

export const INBOX_ACCOUNT_ACTIONS_HTML = `
<div class="pazo-header-account"><button id="accountMenuTrigger" type="button" class="pazo-icon-button" onclick="toggleAccountMenu()" aria-label="Conta e opções" aria-haspopup="true" aria-expanded="false" aria-controls="accountQuickMenu"><span class="pazo-account-icon"><i class="fa-regular fa-user" aria-hidden="true"></i></span><span id="headerAccountName" class="pazo-account-name"></span></button>
    <button id="staffLogout" type="button" class="pazo-icon-button" onclick="handleLogout()" aria-label="Sair" title="Sair" hidden><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i></button>
    <button id="trialStatusWidget" class="hidden" onclick="selectNavigationTab('onboarding')" title="Ver situação da conta e plano"><i id="trialStatusIcon" hidden></i><span id="trialDaysBadge">Minha conta</span><span id="trialMessagesBadge" hidden></span></button>
    <div class="hidden"><div class="pazo-user-details"><p class="pazo-field-hint">Titular da Conta (Pessoa Física)</p><div id="topUserName" class="pazo-user-name"></div><div id="topUserEmail" class="pazo-user-email"></div></div><button onclick="handleLogout()" class="pazo-icon-button" title="Sair da conta" aria-label="Sair da conta"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i></button></div>
  </div>
`;
