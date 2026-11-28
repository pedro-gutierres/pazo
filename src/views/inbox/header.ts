import {
  accountOverviewPath,
  channelNames,
  connectionTab,
} from '../../shared/dashboard-navigation';
import { escapeHtml } from '../../shared/http';
import type { SupportedChannel } from '../../channels/channels';
import type { PortalContextSummary } from '../../shared/types';

function channelMenu(channel: SupportedChannel, hasWorkspace: boolean) {
  const name = channelNames[channel];
  const adminHidden = hasWorkspace ? ' hidden' : '';
  return `
  <button type="button" class="pazo-nav-item" data-nav-tab="${connectionTab(channel)}" data-channel-admin data-channel-theme="${channel}"${adminHidden} aria-label="${name}" onclick="selectNavigationTab('${connectionTab(channel)}')">
    <i class="fa-brands fa-${channel} pazo-nav-channel-icon" aria-hidden="true"></i><span>${name}</span>
  </button>`;
}

export function inboxHeaderHtml(
  userSlug: string | undefined,
  hasWorkspace: boolean,
  initialTitle: string,
  portal?: PortalContextSummary,
): string {
  const current = ' aria-current="page"';
  const workspaceHidden = hasWorkspace ? ' hidden' : '';
  const isTeamPortal = portal?.kind === 'team';
  const isTeamMember = isTeamPortal && portal?.teamRole === 'member';
  const brandHref = isTeamMember ? '#conversas' : accountOverviewPath(userSlug);
  const brandAttrs = isTeamMember
    ? `href="${brandHref}" onclick="event.preventDefault();selectNavigationTab('conversas')" aria-label="Pazo, Conversas"`
    : `href="${brandHref}" aria-label="Pazo, Visão geral"`;
  return `
<button class="pazo-nav-backdrop" onclick="closeVerticalMenu()" aria-label="Fechar navegação" tabindex="-1"></button>
<aside id="verticalMenuContainer" class="pazo-sidebar" aria-label="Navegação do Pazo">
  <a ${brandAttrs} class="pazo-brand"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a>
  <button type="button" class="pazo-nav-item" data-nav-tab="overview"${hasWorkspace ? '' : current}${isTeamMember ? ' hidden' : ''} aria-label="Visão geral" title="Visão geral" onclick="selectNavigationTab('overview')"><i class="fa-solid fa-table-cells-large" aria-hidden="true"></i><span>Visão geral</span></button>
  ${isTeamPortal ? '' : `<button type="button" class="pazo-nav-item" data-nav-tab="equipe" hidden aria-label="Equipe" title="Equipe" onclick="selectNavigationTab('equipe')"><i class="fa-solid fa-users" aria-hidden="true"></i><span>Equipe</span></button>`}
  <div class="pazo-nav-divider" role="separator"></div>

  <!-- Seletor interativo de Workspace no Menu Lateral -->
  <div id="sidebarWorkspaceWrapper" class="pazo-sidebar-ws-wrapper relative mb-3">
    <button id="sidebarWorkspaceBtn" type="button" class="w-full flex items-center gap-2.5 px-[13px] py-2 rounded-lg text-left bg-transparent hover:bg-pazo-soft transition group cursor-pointer" onclick="toggleWorkspaceDropdown(event)" aria-haspopup="true" aria-expanded="false" aria-controls="sidebarWorkspaceDropdown" title="Seletor de Workspace">
      <span id="sidebarWsIcon" class="w-[18px] flex items-center justify-center text-[15px] shrink-0 text-pazo-muted group-hover:text-pazo-text" aria-hidden="true">
        <i class="fa-solid fa-layer-group"></i>
      </span>
      <span id="sidebarWsLabel" class="min-w-0 flex-1 text-xs font-semibold text-pazo-text truncate">Selecione um workspace</span>
      <i id="sidebarWsChevron" class="fa-solid fa-chevron-down text-[10px] text-pazo-muted group-hover:text-pazo-text transition-transform shrink-0" aria-hidden="true"></i>
    </button>

    <!-- Lista suspensa de Workspaces acessíveis -->
    <div id="sidebarWorkspaceDropdown" class="hidden absolute left-0 right-0 top-full mt-1.5 z-50 bg-pazo-panel rounded-xl border border-pazo-line overflow-hidden py-1.5 transition-all text-xs pazo-floating-panel" style="max-height: 320px; overflow-y: auto;">
      <div id="sidebarWorkspacesList" class="space-y-0.5 px-1.5 py-0.5">
        <!-- Renderizado dinamicamente via JS -->
      </div>
      <div id="sidebarCreateWorkspaceWrap" class="border-t border-pazo-line mt-1.5 pt-1.5 px-1.5"${isTeamPortal ? ' hidden' : ''}>
        <button id="sidebarBtnCreateWorkspace" type="button" class="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-pazo-text hover:bg-pazo-soft font-semibold transition" onclick="triggerCreateWorkspaceFromSidebar(event)">
          <i class="fa-solid fa-plus text-pazo-accent text-xs" aria-hidden="true"></i>
          <span>Criar novo workspace</span>
        </button>
      </div>
    </div>
  </div>

  <nav id="verticalMenuDropdown" aria-label="Menu principal"${hasWorkspace ? '' : ' hidden'}>
    <button type="button" class="pazo-nav-item" data-nav-tab="conversas" aria-label="Conversas" title="Conversas" onclick="selectNavigationTab('conversas')"><i class="fa-regular fa-comments" aria-hidden="true"></i><span>Conversas</span></button>
    <button class="pazo-nav-item" data-nav-tab="crm"${workspaceHidden} aria-label="Funil" title="Funil" onclick="selectNavigationTab('crm')"><i class="fa-solid fa-filter" aria-hidden="true"></i><span>Funil</span></button>
    <button class="pazo-nav-item" data-nav-tab="agenda"${workspaceHidden} aria-label="Agenda" title="Agenda" onclick="selectNavigationTab('agenda')"><i class="fa-regular fa-calendar" aria-hidden="true"></i><span>Agenda</span></button>
    <button class="pazo-nav-item" data-nav-tab="followup"${workspaceHidden} aria-label="Follow-up" title="Follow-up" onclick="selectNavigationTab('followup')"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><span>Follow-up</span></button>
    <div class="pazo-nav-group-divider" role="separator" data-channel-admin${workspaceHidden}></div>
    <button class="pazo-nav-item" data-nav-tab="regras"${workspaceHidden} aria-label="Regras" title="Regras" onclick="selectNavigationTab('regras')"><i class="fa-solid fa-sliders" aria-hidden="true"></i><span>Regras</span></button>
    <button class="pazo-nav-item" data-nav-tab="ativacao"${workspaceHidden} aria-label="Ativação" title="Ativação" onclick="selectNavigationTab('ativacao')"><i class="fa-solid fa-power-off" aria-hidden="true"></i><span>Ativação</span></button>
    <button class="pazo-nav-item" data-nav-tab="offers"${workspaceHidden} aria-label="Catálogo" title="Catálogo" onclick="selectNavigationTab('offers')"><i class="fa-solid fa-tags" aria-hidden="true"></i><span>Catálogo</span></button>
    <div class="pazo-nav-group-divider" role="separator" data-channel-admin${workspaceHidden}></div>
    ${channelMenu('whatsapp', hasWorkspace)}
    ${channelMenu('instagram', hasWorkspace)}
    <button class="pazo-nav-item" data-nav-tab="tracking"${workspaceHidden} aria-label="Tráfego &amp; Integrações" title="Tráfego &amp; Integrações" onclick="selectNavigationTab('tracking')"><i class="fa-solid fa-chart-line" aria-hidden="true"></i><span>Tráfego &amp; Integrações</span></button>
    <button id="workspaceSettingsIconBtn" type="button" class="pazo-nav-item" data-nav-tab="workspace-settings"${workspaceHidden} aria-label="Configurações" title="Configurações" onclick="selectNavigationTab('workspace-settings')"><i class="fa-solid fa-gear" aria-hidden="true"></i><span>Configurações</span><i id="workspaceSettingsWarningIcon" class="fa-solid fa-triangle-exclamation pazo-nav-warning-icon" aria-hidden="true" hidden></i></button>
  </nav>
  <p id="onboardingRefreshNotice" class="hidden pazo-field-hint" role="status" aria-live="polite"></p>
  <div class="hidden"><div id="topClinicNameBadge">Meu negócio</div><div id="businessSubtitle">Seu espaço no Pazo</div></div>
  <div class="pazo-sidebar-footer">
    <button id="sidebarCollapseTrigger" type="button" class="pazo-icon-button pazo-sidebar-collapse" onclick="toggleSidebarCollapse()" aria-label="Recolher menu" aria-expanded="true" aria-controls="verticalMenuDropdown" title="Recolher menu"><span class="pazo-sidebar-mode-icon" aria-hidden="true"></span></button>
  </div>
  <div class="pazo-topbar-title"><button id="verticalMenuTrigger" class="pazo-icon-button pazo-menu-toggle" onclick="toggleVerticalMenu(event)" aria-label="Abrir navegação" aria-expanded="false" aria-controls="verticalMenuContainer"><i class="fa-solid fa-bars" aria-hidden="true"></i></button><span id="selectedMenuLabel" class="pazo-page-title" aria-hidden="true">${initialTitle}</span></div>
</aside>
<div id="accountQuickMenu" class="pazo-account-menu hidden" aria-label="Opções da conta"><button data-nav-tab="account" onclick="accountMenuNavigate('account')"><i class="fa-regular fa-user" aria-hidden="true"></i><span>Conta</span></button><button data-nav-tab="plan" hidden onclick="accountMenuNavigate('plan')"><i class="fa-regular fa-credit-card" aria-hidden="true"></i><span>Plano</span></button><button onclick="toggleTheme();updateAccountThemeLabel()"><i id="themeIcon" class="fa-solid fa-moon" aria-hidden="true"></i><span id="accountThemeLabel">Modo escuro</span></button><button onclick="closeAccountMenu();handleLogout()"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i><span>Sair</span></button></div>
`;
}

export function inboxAccountActionsHtml(
  userName: string | undefined,
  hasWorkspace: boolean,
): string {
  const safeName = userName ? escapeHtml(userName) : '';
  const initialBadge = userName
    ? escapeHtml(userName.trim().split(/\s+/).slice(0, 2).join(' ').toLocaleUpperCase('pt-BR'))
    : '';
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
        ${(['whatsapp', 'instagram'] as const)
          .map(
            (channel) => `
        <button type="button" class="pazo-connection-row" data-connection-channel="${channel}" data-channel-theme="${channel}" disabled>
          <i class="fa-brands fa-${channel}" aria-hidden="true"></i><span>${channelNames[channel]}</span>
          <i class="pazo-connection-state" aria-hidden="true"></i><span class="pazo-sr-only" data-connection-label></span>
        </button>`,
          )
          .join('')}
      </div>
    </section>
    <button id="accountMenuTrigger" type="button" class="pazo-icon-button" onclick="toggleAccountMenu()" aria-label="Conta e opções" aria-haspopup="true" aria-expanded="false" aria-controls="accountQuickMenu"><span class="pazo-account-icon"><i class="fa-regular fa-user" aria-hidden="true"></i></span><span id="headerAccountName" class="pazo-account-name">${initialBadge}</span></button>
    <div class="hidden"><div class="pazo-user-details"><p class="pazo-field-hint">Titular da Conta (Pessoa Física)</p><div id="topUserName" class="pazo-user-name">${safeName}</div><div id="topUserEmail" class="pazo-user-email"></div></div><button onclick="handleLogout()" class="pazo-icon-button" title="Sair da conta" aria-label="Sair da conta"><i class="fa-solid fa-arrow-right-from-bracket" aria-hidden="true"></i></button></div>
  </div>
`;
}
