import { TEAM_ENTRY_LABELS } from '../../shared/team-roles';
import { dashboardMounts } from '../dashboard/mounts';
import { effect } from '@preact/signals';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { IconName } from '../../shared/icons';
import { accountPath, connectionTab, channelNames } from '../../shared/dashboard-navigation';
import { mountScreen } from '../components/mount';
import { PazoIcon } from '../components/pazo-icon';
import { ChevronIcon } from '../components/icons';
import type { Appearance } from './appearance';
import { dashboardContext } from './context';
import { isTeamPortal, selectNavigationTab, teamEntry } from './router';
import { currentAccess, currentUser, sidebarPage, type ChatChannel } from './state';
import { closeVerticalMenu } from './navigation';
import { headerOverlay, connectionCheckFailed, closeHeaderMenus } from './header-state';
import { handleLogout } from './session';
import { appearance, setAppearance } from './theme';
import { isWorkspaceSelected } from './workspaces';

const channels = ['whatsapp', 'instagram'] as const;

type AccountItem = { tab: string; label: string; icon: IconName };

/** Telas da Conta, todas no botão Conta, em qualquer tela. */
const ACCOUNT_ITEMS: readonly AccountItem[] = [
  { tab: 'overview', label: 'Meus negócios', icon: 'overview' },
  { tab: 'account', label: 'Meus dados', icon: 'user' },
  { tab: 'acessos', label: 'Pessoas e acessos', icon: 'team' },
  { tab: 'plan', label: 'Plano e cobrança', icon: 'card' },
];

const APPEARANCES: readonly { value: Appearance; label: string; icon: IconName }[] = [
  { value: 'system', label: 'Sistema', icon: 'monitor' },
  { value: 'light', label: 'Claro', icon: 'sun' },
  { value: 'dark', label: 'Escuro', icon: 'moon' },
];

type HeaderProps = {
  title: string;
  /** Telas da Conta que esta pessoa tem. */
  items: readonly AccountItem[];
  userSlug: string | undefined;
  hasWorkspace: boolean;
  canOpenConnections: boolean;
  status: Partial<Record<ChatChannel, { connected: boolean }>> | null;
  statusError: boolean;
  activeTab: string | undefined;
  appearance: Appearance;
  setAppearance: (appearance: Appearance) => void;
  overlay: typeof headerOverlay.value;
  close: () => void;
  open: (overlay: HeaderProps['overlay']) => void;
  select: (tab: string) => void;
  logout: (opener?: HTMLElement | null) => void;
};

function DashboardHeader(props: HeaderProps) {
  const menu = useRef<HTMLElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const notificationTrigger = useRef<HTMLButtonElement>(null);
  const connectionTrigger = useRef<HTMLButtonElement>(null);
  const notifications = useRef<HTMLElement>(null);
  const connections = useRef<HTMLElement>(null);
  const menuItems = useRef<(HTMLButtonElement | null)[]>([]);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  useLayoutEffect(() => {
    const trigger =
      props.overlay === 'account'
        ? accountTrigger.current
        : props.overlay === 'notifications'
          ? notificationTrigger.current
          : connectionTrigger.current;
    const panel =
      props.overlay === 'account'
        ? menu.current
        : props.overlay === 'notifications'
          ? notifications.current
          : connections.current;
    if (props.overlay !== 'account') setAppearanceOpen(false);
    if (!props.overlay || !trigger || !panel) return;

    if (props.overlay === 'account') {
      const rect = trigger.getBoundingClientRect();
      const top = rect.bottom + 8;
      panel.style.top = `${top}px`;
      panel.style.right = `${Math.max(8, innerWidth - rect.right)}px`;
      panel.style.maxHeight = `${Math.max(0, innerHeight - top - 8)}px`;
      menuItems.current[0]?.focus({ preventScroll: true });
    }
    const outside = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !trigger.contains(event.target) &&
        !panel.contains(event.target)
      )
        props.close();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      props.close();
      trigger.focus();
    };
    const moveFocus = (event: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const items = menuItems.current.filter(
        (item) => item != null && !item.closest('.pz-account-options[inert]'),
      );
      const index = event.target instanceof HTMLButtonElement ? items.indexOf(event.target) : -1;
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    };
    document.addEventListener('click', outside);
    document.addEventListener('keydown', closeOnEscape);
    if (props.overlay === 'account') {
      window.addEventListener('resize', props.close);
      panel.addEventListener('keydown', moveFocus);
    }
    return () => {
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', props.close);
      panel.removeEventListener('keydown', moveFocus);
    };
  }, [props.overlay]);

  const notificationOpen = props.overlay === 'notifications';
  const connectionsOpen = props.overlay === 'connections';
  const accountOpen = props.overlay === 'account';
  const currentAppearance =
    APPEARANCES.find(({ value }) => value === props.appearance) ?? APPEARANCES[0]!;
  const statusMessage = !props.hasWorkspace
    ? 'Selecione um negócio para ver as conexões.'
    : props.statusError
      ? 'Não foi possível verificar as conexões.'
      : 'Verificando conexões…';
  return (
    <>
      <header class={`pz-dashboard-page-header${props.hasWorkspace ? '' : ' pz-account-bar'}`}>
        {!props.hasWorkspace ? (
          <>
            <a class="pz-brand" href={accountPath(props.userSlug)} aria-label="Pazo">
              <span class="pz-brand-mark" aria-hidden="true" />
              <span class="pz-brand-name">pazo</span>
            </a>
            {/* Meus negócios já tem o título na própria tela, ao lado de Novo negócio. */}
            <h1
              id="dashboardPageHeader"
              class={props.activeTab === 'overview' ? 'sr-only' : undefined}
            >
              {props.title}
            </h1>
          </>
        ) : (
          <h1 id="dashboardPageHeader">{props.title}</h1>
        )}
        <div class="pz-header-account">
          <button
            id="notificationsTrigger"
            type="button"
            class="pz-icon-button pz-header-popover-trigger"
            data-header-popover
            aria-label="Notificações"
            title="Notificações"
            aria-expanded={notificationOpen}
            aria-controls="notificationsPopover"
            ref={notificationTrigger}
            onClick={() => props.open('notifications')}
          >
            <PazoIcon name="bell" />
          </button>
          <section
            id="notificationsPopover"
            class="pz-header-popover"
            aria-labelledby="notificationsTitle"
            hidden={!notificationOpen}
            ref={notifications}
          >
            <h2 id="notificationsTitle">Notificações</h2>
            <p>Nenhuma notificação no momento.</p>
          </section>
          <button
            id="connectionStatusTrigger"
            type="button"
            hidden={!props.hasWorkspace}
            class="pz-icon-button pz-header-popover-trigger"
            data-header-popover
            aria-label="Status das conexões"
            title="Status das conexões"
            aria-expanded={connectionsOpen}
            aria-controls="connectionStatusPopover"
            ref={connectionTrigger}
            onClick={() => props.open('connections')}
          >
            <PazoIcon name="link" />
            <span
              id="connectionStatusNeutral"
              class="pz-connection-neutral"
              aria-hidden="true"
              hidden={props.hasWorkspace}
            />
          </button>
          <section
            id="connectionStatusPopover"
            class="pz-header-popover"
            aria-labelledby="connectionStatusTitle"
            hidden={!connectionsOpen}
            ref={connections}
          >
            <h2 id="connectionStatusTitle">Status das conexões</h2>
            <p id="connectionStatusMessage" role="status" hidden={Boolean(props.status)}>
              {statusMessage}
            </p>
            <div id="connectionStatusChannels" hidden={!props.status}>
              {channels.map((channel) => {
                const connected = props.status?.[channel]?.connected;
                const state =
                  connected === true
                    ? 'connected'
                    : connected === false
                      ? 'disconnected'
                      : 'unknown';
                return (
                  <button
                    key={channel}
                    type="button"
                    class="pz-connection-row"
                    data-connection-channel={channel}
                    data-channel-theme={channel}
                    disabled={!props.canOpenConnections}
                    onClick={() => {
                      connectionTrigger.current?.focus();
                      props.select(connectionTab(channel));
                    }}
                  >
                    <PazoIcon name={channel} class="pz-connection-brand" />
                    <span>{channelNames[channel]}</span>
                    <span class="pz-connection-state" data-state={state} aria-hidden="true">
                      <PazoIcon
                        name={
                          state === 'connected'
                            ? 'check'
                            : state === 'disconnected'
                              ? 'close'
                              : 'minus'
                        }
                      />
                    </span>
                    <span class="pz-sr-only" data-connection-label>
                      {connected === true
                        ? 'Conectado'
                        : connected === false
                          ? 'Desconectado'
                          : 'Status indisponível'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
          <button
            id="accountMenuTrigger"
            type="button"
            class="pz-icon-button"
            aria-label="Conta e opções"
            aria-haspopup="true"
            aria-expanded={accountOpen}
            aria-controls="accountQuickMenu"
            ref={accountTrigger}
            onClick={() => props.open('account')}
          >
            <span class="pz-account-icon">
              <PazoIcon name="user" />
            </span>
            <span id="headerAccountName" class="pz-account-name">
              Conta
            </span>
          </button>
        </div>
      </header>
      <nav
        id="accountQuickMenu"
        class="pz-account-menu"
        data-open={accountOpen}
        inert={!accountOpen}
        aria-label="Opções da conta"
        ref={menu}
      >
        {props.items.map(({ tab, label, icon }, index) => (
          <button
            key={tab}
            type="button"
            data-nav-tab={tab}
            aria-current={props.activeTab === tab ? 'page' : undefined}
            ref={(el) => {
              menuItems.current[index] = el;
            }}
            onClick={() => props.select(tab)}
          >
            <PazoIcon name={icon} />
            <span>{label}</span>
          </button>
        ))}
        <button
          type="button"
          data-account-action="appearance"
          aria-expanded={appearanceOpen}
          aria-controls="accountAppearance"
          ref={(el) => {
            menuItems.current[props.items.length] = el;
          }}
          onClick={() => setAppearanceOpen(!appearanceOpen)}
        >
          <PazoIcon name={currentAppearance.icon} />
          <span>Aparência</span>
          <span class="pz-account-value">{currentAppearance.label}</span>
          <span class="pz-account-chevron" aria-hidden="true">
            <ChevronIcon />
          </span>
        </button>
        <div
          id="accountAppearance"
          class="pz-account-options"
          data-open={appearanceOpen}
          inert={!appearanceOpen}
        >
          <div>
            {APPEARANCES.map(({ value, label }, index) => (
              <button
                key={value}
                type="button"
                data-appearance={value}
                aria-pressed={props.appearance === value}
                ref={(el) => {
                  menuItems.current[props.items.length + 1 + index] = el;
                }}
                onClick={() => props.setAppearance(value)}
              >
                <span>{label}</span>
                {props.appearance === value && <PazoIcon name="check" />}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          data-account-action="logout"
          ref={(el) => {
            menuItems.current[props.items.length + 1 + APPEARANCES.length] = el;
          }}
          onClick={() => props.logout(accountTrigger.current)}
        >
          <PazoIcon name="logout" />
          <span>Sair</span>
        </button>
      </nav>
    </>
  );
}

export function mountDashboardHeader() {
  const root = dashboardMounts.dashboardHeaderRoot;
  if (!root) return;
  effect(() => {
    const hasWorkspace = isWorkspaceSelected();
    const page = sidebarPage.value;
    const user = currentUser.value;
    const entry = teamEntry();
    const homeLabel = entry ? TEAM_ENTRY_LABELS[entry] : 'Meus negócios';
    // No endereço da equipe, pessoas e plano são de quem é dono da conta. Quem só atende ou
    // acompanha volta, no lugar de Meus negócios, à própria tela de trabalho.
    const items = !isTeamPortal()
      ? ACCOUNT_ITEMS
      : ACCOUNT_ITEMS.filter(({ tab }) => tab === 'overview' || tab === 'account').map((item) =>
          entry && item.tab === 'overview' ? { ...item, label: homeLabel } : item,
        );
    mountScreen(
      root,
      <DashboardHeader
        title={page?.title || (entry || !hasWorkspace ? homeLabel : TEAM_ENTRY_LABELS.inicio)}
        items={items}
        userSlug={dashboardContext.userSlug || user?.slug}
        hasWorkspace={hasWorkspace}
        canOpenConnections={hasWorkspace && user?.canManageWorkspace === true}
        status={hasWorkspace ? currentAccess.value?.channels || null : null}
        statusError={connectionCheckFailed.value}
        activeTab={page?.tab}
        appearance={appearance.value}
        setAppearance={setAppearance}
        overlay={headerOverlay.value}
        close={closeHeaderMenus}
        open={(overlay) => {
          const open = headerOverlay.value === overlay ? null : overlay;
          headerOverlay.value = open;
          if (open && open !== 'account') closeVerticalMenu();
        }}
        select={(tab) => {
          // Fora de um negócio, quem não tem Meus negócios volta pelo endereço da conta.
          if (tab === 'overview' && entry && !hasWorkspace)
            location.assign(accountPath(dashboardContext.userSlug || user?.slug));
          else void selectNavigationTab(tab);
        }}
        logout={(opener) => {
          closeHeaderMenus();
          void handleLogout(opener);
        }}
      />,
    );
  });
}
