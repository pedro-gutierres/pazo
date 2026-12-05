import { channelNames } from '../../shared/dashboard-navigation';
import { escapeHtml } from '../../shared/http';
import { icon } from '../../shared/icons';

export function inboxAccountActionsHtml(
  userName: string | undefined,
  hasWorkspace: boolean,
): string {
  const safeName = userName ? escapeHtml(userName) : '';
  const initialBadge = userName
    ? escapeHtml(userName.trim().split(/\s+/).slice(0, 2).join(' ').toLocaleUpperCase('pt-BR'))
    : '';
  return `
  <div class="pz-header-account">
    <button id="notificationsTrigger" type="button" class="pz-icon-button pz-header-popover-trigger" data-header-popover aria-label="Notificações" title="Notificações" aria-expanded="false" aria-controls="notificationsPopover">${icon('bell')}</button>
    <section id="notificationsPopover" class="pz-header-popover" aria-labelledby="notificationsTitle" hidden>
      <h2 id="notificationsTitle">Notificações</h2>
      <p>Nenhuma notificação no momento.</p>
    </section>
    <button id="connectionStatusTrigger" type="button" class="pz-icon-button pz-header-popover-trigger" data-header-popover aria-label="Status das conexões" title="Status das conexões" aria-expanded="false" aria-controls="connectionStatusPopover">
      ${icon('link')}<span id="connectionStatusNeutral" class="pz-connection-neutral" aria-hidden="true"${hasWorkspace ? ' hidden' : ''}></span>
    </button>
    <section id="connectionStatusPopover" class="pz-header-popover" aria-labelledby="connectionStatusTitle" hidden>
      <h2 id="connectionStatusTitle">Status das conexões</h2>
      <p id="connectionStatusMessage" role="status">${hasWorkspace ? 'Verificando conexões…' : 'Selecione um negócio para ver as conexões.'}</p>
      <div id="connectionStatusChannels" hidden>
        ${(['whatsapp', 'instagram'] as const)
          .map(
            (channel) => `
        <button type="button" class="pz-connection-row" data-connection-channel="${channel}" data-channel-theme="${channel}" disabled>
          ${icon(channel, 'pz-connection-brand')}<span>${channelNames[channel]}</span>
          <span class="pz-connection-state" data-state="unknown" aria-hidden="true">${icon('minus')}</span><span class="pz-sr-only" data-connection-label></span>
        </button>`,
          )
          .join('')}
      </div>
    </section>
    <button id="accountMenuTrigger" type="button" class="pz-icon-button" aria-label="Conta e opções" aria-haspopup="true" aria-expanded="false" aria-controls="accountQuickMenu"><span class="pz-account-icon">${icon('user')}</span><span id="headerAccountName" class="pz-account-name">${initialBadge}</span></button>
    <div class="hidden"><div class="pz-user-details"><p class="pz-field-hint">Titular da Conta (Pessoa Física)</p><div id="topUserName" class="pz-user-name">${safeName}</div><div id="topUserEmail" class="pz-user-email"></div></div><button type="button" data-account-action="logout" class="pz-icon-button" title="Sair da conta" aria-label="Sair da conta">${icon('logout')}</button></div>
  </div>
`;
}

export const accountQuickMenuHtml = `<div id="accountQuickMenu" class="pz-account-menu hidden" aria-label="Opções da conta"><button type="button" data-nav-tab="account">${icon('user')}<span>Conta</span></button><button type="button" data-nav-tab="plan" hidden>${icon('card')}<span>Plano</span></button><button type="button" data-account-action="toggle-theme"><span id="themeIcon" aria-hidden="true">${icon('moon')}</span><span id="accountThemeLabel">Modo escuro</span></button><button type="button" data-account-action="logout">${icon('logout')}<span>Sair</span></button></div>`;
