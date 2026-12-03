import {
  accountOverviewPath,
  channelNames,
  connectionTab,
} from '../../shared/dashboard-navigation';
import { escapeHtml } from '../../shared/http';
import { icon } from '../../shared/icons';
import type { SupportedChannel } from '../../channels';
import type { PortalContextSummary } from '../../shared/types';

function channelMenu(channel: SupportedChannel, hasWorkspace: boolean) {
  const name = channelNames[channel];
  const adminHidden = hasWorkspace ? ' hidden' : '';
  return `
  <button type="button" class="pazo-nav-item" data-nav-tab="${connectionTab(channel)}" data-channel-admin data-channel-theme="${channel}"${adminHidden} aria-label="${name}">
    ${icon(channel, 'pazo-nav-icon pazo-nav-channel-icon')}<span>${name}</span>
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
    ? `href="${brandHref}" data-nav-brand-tab="conversas" aria-label="Pazo, Conversas"`
    : `href="${brandHref}" aria-label="Pazo, Visão geral"`;
  return `
<button id="navBackdrop" type="button" class="pazo-nav-backdrop" aria-label="Fechar navegação" tabindex="-1"></button>
<aside id="verticalMenuContainer" class="pazo-sidebar" aria-label="Navegação do Pazo">
  <a ${brandAttrs} class="pazo-brand"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a>
  <button type="button" class="pazo-nav-item" data-nav-tab="overview"${hasWorkspace ? '' : current}${isTeamMember ? ' hidden' : ''} aria-label="Visão geral" title="Visão geral">${icon('overview', 'pazo-nav-icon')}<span>Visão geral</span></button>
  ${isTeamPortal ? '' : `<button type="button" class="pazo-nav-item" data-nav-tab="equipe" hidden aria-label="Equipe" title="Equipe">${icon('team', 'pazo-nav-icon')}<span>Equipe</span></button>`}
  <div class="pazo-nav-divider" role="separator"></div>

  <!-- Seletor interativo de Workspace no Menu Lateral -->
  <div id="sidebarWorkspaceWrapper" class="pazo-sidebar-ws-wrapper">
    <button id="sidebarWorkspaceBtn" type="button" class="pazo-ws-button" aria-haspopup="true" aria-expanded="false" aria-controls="sidebarWorkspaceDropdown" title="Trocar de negócio">
      <span id="sidebarWsIcon" class="pazo-ws-icon" aria-hidden="true">${icon('workspace', 'pazo-nav-icon')}</span>
      <span id="sidebarWsLabel" class="pazo-ws-label">Selecione um negócio</span>
      <span id="sidebarWsChevron" class="pazo-ws-chevron" aria-hidden="true">${icon('chevron')}</span>
    </button>

    <!-- Lista suspensa de Workspaces acessíveis -->
    <div id="sidebarWorkspaceDropdown" class="pazo-ws-dropdown hidden">
      <div id="sidebarWorkspacesList" class="pazo-ws-list">
        <!-- Renderizado dinamicamente via JS -->
      </div>
      <div id="sidebarCreateWorkspaceWrap" class="pazo-ws-create"${isTeamPortal ? ' hidden' : ''}>
        <button id="sidebarBtnCreateWorkspace" type="button" class="pazo-ws-option">
          ${icon('plus')}
          <span>Criar novo negócio</span>
        </button>
      </div>
    </div>
  </div>

  <nav id="verticalMenuDropdown" aria-label="Menu principal"${hasWorkspace ? '' : ' hidden'}>
    <button type="button" class="pazo-nav-item" data-nav-tab="conversas" aria-label="Conversas" title="Conversas">${icon('chat', 'pazo-nav-icon')}<span>Conversas</span></button>
    <button class="pazo-nav-item" data-nav-tab="crm"${workspaceHidden} aria-label="Funil" title="Funil">${icon('funnel', 'pazo-nav-icon')}<span>Funil</span><span id="crmPendingCount" class="pazo-count" hidden></span></button>
    <button class="pazo-nav-item" data-nav-tab="agenda"${workspaceHidden} aria-label="Agenda" title="Agenda">${icon('calendar', 'pazo-nav-icon')}<span>Agenda</span><span id="agendaPendingCount" class="pazo-count" hidden></span></button>
    <button class="pazo-nav-item" data-nav-tab="followup"${workspaceHidden} aria-label="Follow-up" title="Follow-up">${icon('followup', 'pazo-nav-icon')}<span>Follow-up</span></button>
    <div class="pazo-nav-group-divider" role="separator" data-channel-admin${workspaceHidden}></div>
    <button class="pazo-nav-item" data-nav-tab="regras"${workspaceHidden} aria-label="Regras" title="Regras">${icon('rules', 'pazo-nav-icon')}<span>Regras</span></button>
    <button class="pazo-nav-item" data-nav-tab="ativacao"${workspaceHidden} aria-label="Ativação" title="Ativação">${icon('power', 'pazo-nav-icon')}<span>Ativação</span></button>
    <button class="pazo-nav-item" data-nav-tab="offers"${workspaceHidden} aria-label="Catálogo" title="Catálogo">${icon('tag', 'pazo-nav-icon')}<span>Catálogo</span></button>
    <div class="pazo-nav-group-divider" role="separator" data-channel-admin${workspaceHidden}></div>
    ${channelMenu('whatsapp', hasWorkspace)}
    ${channelMenu('instagram', hasWorkspace)}
    <button class="pazo-nav-item" data-nav-tab="tracking"${workspaceHidden} aria-label="Tráfego &amp; Integrações" title="Tráfego &amp; Integrações">${icon('chart', 'pazo-nav-icon')}<span>Tráfego &amp; Integrações</span></button>
    <button id="workspaceSettingsIconBtn" type="button" class="pazo-nav-item" data-nav-tab="workspace-settings"${workspaceHidden} aria-label="Configurações" title="Configurações">${icon('settings', 'pazo-nav-icon')}<span>Configurações</span><span id="workspaceSettingsWarningIcon" class="pazo-nav-warning-icon" aria-hidden="true" hidden>${icon('alert')}</span></button>
  </nav>
  <p id="onboardingRefreshNotice" class="hidden pazo-field-hint" role="status" aria-live="polite"></p>
  <div class="hidden"><div id="topBusinessNameBadge">Meu negócio</div><div id="businessSubtitle">Seu espaço no Pazo</div></div>
  <div class="pazo-sidebar-footer">
    <button id="sidebarCollapseTrigger" type="button" class="pazo-icon-button pazo-sidebar-collapse" aria-label="Recolher menu" aria-expanded="true" aria-controls="verticalMenuDropdown" title="Recolher menu"><span class="pazo-sidebar-mode-icon" aria-hidden="true"></span></button>
  </div>
  <div class="pazo-topbar-title"><button id="verticalMenuTrigger" class="pazo-icon-button pazo-menu-toggle" aria-label="Abrir navegação" aria-expanded="false" aria-controls="verticalMenuContainer">${icon('menu')}</button><span id="selectedMenuLabel" class="pazo-page-title" aria-hidden="true">${initialTitle}</span></div>
</aside>
<div id="accountQuickMenu" class="pazo-account-menu hidden" aria-label="Opções da conta"><button type="button" data-nav-tab="account">${icon('user')}<span>Conta</span></button><button type="button" data-nav-tab="plan" hidden>${icon('card')}<span>Plano</span></button><button type="button" data-account-action="toggle-theme"><span id="themeIcon" aria-hidden="true">${icon('moon')}</span><span id="accountThemeLabel">Modo escuro</span></button><button type="button" data-account-action="logout">${icon('logout')}<span>Sair</span></button></div>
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
    <button id="notificationsTrigger" type="button" class="pazo-icon-button pazo-header-popover-trigger" data-header-popover aria-label="Notificações" title="Notificações" aria-expanded="false" aria-controls="notificationsPopover">${icon('bell')}</button>
    <section id="notificationsPopover" class="pazo-header-popover" aria-labelledby="notificationsTitle" hidden>
      <h2 id="notificationsTitle">Notificações</h2>
      <p>Nenhuma notificação no momento.</p>
    </section>
    <button id="connectionStatusTrigger" type="button" class="pazo-icon-button pazo-header-popover-trigger" data-header-popover aria-label="Status das conexões" title="Status das conexões" aria-expanded="false" aria-controls="connectionStatusPopover">
      ${icon('link')}<span id="connectionStatusNeutral" class="pazo-connection-neutral" aria-hidden="true"${hasWorkspace ? ' hidden' : ''}></span>
    </button>
    <section id="connectionStatusPopover" class="pazo-header-popover" aria-labelledby="connectionStatusTitle" hidden>
      <h2 id="connectionStatusTitle">Status das conexões</h2>
      <p id="connectionStatusMessage" role="status">${hasWorkspace ? 'Verificando conexões…' : 'Selecione um negócio para ver as conexões.'}</p>
      <div id="connectionStatusChannels" hidden>
        ${(['whatsapp', 'instagram'] as const)
          .map(
            (channel) => `
        <button type="button" class="pazo-connection-row" data-connection-channel="${channel}" data-channel-theme="${channel}" disabled>
          ${icon(channel, 'pazo-connection-brand')}<span>${channelNames[channel]}</span>
          <span class="pazo-connection-state" data-state="unknown" aria-hidden="true">${icon('minus')}</span><span class="pazo-sr-only" data-connection-label></span>
        </button>`,
          )
          .join('')}
      </div>
    </section>
    <button id="accountMenuTrigger" type="button" class="pazo-icon-button" aria-label="Conta e opções" aria-haspopup="true" aria-expanded="false" aria-controls="accountQuickMenu"><span class="pazo-account-icon">${icon('user')}</span><span id="headerAccountName" class="pazo-account-name">${initialBadge}</span></button>
    <div class="hidden"><div class="pazo-user-details"><p class="pazo-field-hint">Titular da Conta (Pessoa Física)</p><div id="topUserName" class="pazo-user-name">${safeName}</div><div id="topUserEmail" class="pazo-user-email"></div></div><button type="button" data-account-action="logout" class="pazo-icon-button" title="Sair da conta" aria-label="Sair da conta">${icon('logout')}</button></div>
  </div>
`;
}
