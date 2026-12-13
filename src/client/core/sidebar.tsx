import { dashboardMounts } from '../dashboard/mounts';
import { effect } from '@preact/signals';
import { Fragment } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { accountOverviewPath } from '../../shared/dashboard-navigation';
import { isVerticalId, resolveNicheTemplate } from '../../shared/vertical-contract';
import { mountScreen } from '../components/mount';
import { PazoIcon } from '../components/pazo-icon';
import {
  bindSidebarNavigation,
  closeVerticalMenu,
  toggleSidebarCollapse,
  toggleVerticalMenu,
} from './navigation';
import { isTeamMember, selectNavigationTab } from './router';
import { confirmPendingEdits, hasPendingEdits } from './pending-edits';
import { stopPolling } from './polling';
import { dashboardContext } from './context';
import {
  currentAccess,
  currentUser,
  sidebarMobileOpen,
  sidebarCollapsed,
  sidebarPendingAttendance,
  sidebarPendingPayments,
  sidebarOnboardingNotice,
  sidebarSettingsWarning,
  sidebarPage,
  sidebarVisibility,
  sidebarWorkspaceOpen,
  teamStructure,
} from './state';
import {
  availableWorkspaces,
  closeWorkspaceDropdown,
  currentSidebarWorkspace,
  isWorkspaceSelected,
  navigateToWorkspace,
} from './workspaces';
import { WorkspaceSelector, type WorkspaceSelectorProps } from './workspace-selector';
import { buildWorkspaceSidebarZones, type SidebarItem, type SidebarZone } from './sidebar-items';

type SidebarProps = {
  workspace: WorkspaceSelectorProps;
  zones: readonly SidebarZone[];
  title: string;
  businessSubtitle: string;
  currentTab: string;
  hiddenTabs: ReadonlySet<string>;
  teamMember: boolean;
  userSlug: string | undefined;
  collapsed: boolean;
  mobileOpen: boolean;
  pendingPayments: number;
  pendingAttendance: number;
  notice: string;
  settingsWarning: string;
  onTab: (tab: string) => void;
  onLeaveWorkspace: (href: string) => void;
  onCollapse: () => void;
  onToggleMobile: (event: Event) => void;
  onCloseMobile: () => void;
};

function Sidebar(props: SidebarProps) {
  const sidebar = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLElement>(null);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const workspaceRoot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = sidebar.current;
    const marker = indicator.current;
    const navigation = menu.current;
    const trigger = mobileTrigger.current;
    const workspace = workspaceRoot.current;
    if (!root || !marker || !navigation || !trigger || !workspace) return;
    bindSidebarNavigation(root, marker, navigation, trigger);
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !workspace.contains(event.target))
        closeWorkspaceDropdown();
    };
    document.addEventListener('click', closeOutside);
    return () => document.removeEventListener('click', closeOutside);
  }, []);

  const navItem = ({ tab, label, icon: name }: Pick<SidebarItem, 'tab' | 'label' | 'icon'>) => {
    const isSettings = tab === 'workspace-settings';
    const warning = isSettings && props.settingsWarning;
    const active =
      props.currentTab === tab ||
      (tab === 'pessoas' && props.currentTab === 'agenda/profissionais') ||
      (tab === 'atendimento' && (props.currentTab === 'ativacao' || props.currentTab === 'regras'));
    return (
      <button
        key={tab}
        type="button"
        id={isSettings ? 'workspaceSettingsIconBtn' : undefined}
        class="pz-nav-item"
        data-nav-tab={tab}
        hidden={props.hiddenTabs.has(tab)}
        aria-current={active ? 'page' : undefined}
        aria-label={warning ? `${label} — ${warning}` : label}
        title={warning || label}
        onClick={() => props.onTab(tab)}
      >
        <PazoIcon name={name} class="pz-nav-icon" />
        <span>{label}</span>
        {tab === 'agenda' && (
          <span
            id="agendaPendingCount"
            role="img"
            class="pz-count"
            hidden={!props.pendingAttendance}
            aria-label={`${props.pendingAttendance} pendência${props.pendingAttendance === 1 ? '' : 's'} na Agenda`}
          >
            {props.pendingAttendance || ''}
          </span>
        )}
        {tab === 'crm' && (
          <span
            id="crmPendingCount"
            role="img"
            class="pz-count"
            hidden={!props.pendingPayments}
            aria-label={`${props.pendingPayments} pagamento${props.pendingPayments === 1 ? '' : 's'} para confirmar`}
          >
            {props.pendingPayments || ''}
          </span>
        )}
        {isSettings && (
          <span
            id="workspaceSettingsWarningIcon"
            class="pz-nav-warning-icon"
            title={props.settingsWarning}
            aria-hidden="true"
            hidden={!warning}
          >
            <PazoIcon name="alert" />
          </span>
        )}
      </button>
    );
  };
  const sidebarLabel = props.collapsed ? 'Expandir menu' : 'Recolher menu';
  return (
    <>
      <button
        id="navBackdrop"
        type="button"
        class="pz-nav-backdrop"
        aria-label="Fechar navegação"
        tabIndex={-1}
        onClick={props.onCloseMobile}
      />
      <aside
        id="verticalMenuContainer"
        class="pz-sidebar"
        aria-label="Navegação do Pazo"
        ref={sidebar}
      >
        <span class="pz-nav-hover" aria-hidden="true" ref={indicator} />
        <a
          class="pz-brand"
          href={props.teamMember ? '#conversas' : accountOverviewPath(props.userSlug)}
          data-nav-brand-tab={props.teamMember ? 'conversas' : undefined}
          aria-label={props.teamMember ? 'Pazo, Conversas' : 'Pazo, Meus negócios'}
          onClick={(event) => {
            if (props.teamMember) {
              event.preventDefault();
              props.onTab('conversas');
              return;
            }
            if (hasPendingEdits({ leavingWorkspace: true })) {
              event.preventDefault();
              props.onLeaveWorkspace(accountOverviewPath(props.userSlug));
            }
          }}
        >
          <span class="pz-brand-mark" aria-hidden="true" />
          <span class="pz-brand-name">pazo</span>
        </a>
        {!props.teamMember && (
          <a
            id="sidebarBackToBusinesses"
            class="pz-nav-item"
            href={accountOverviewPath(props.userSlug)}
            title="Meus negócios"
            onClick={(event) => {
              if (hasPendingEdits({ leavingWorkspace: true })) {
                event.preventDefault();
                props.onLeaveWorkspace(accountOverviewPath(props.userSlug));
              }
            }}
          >
            <PazoIcon name="arrow-left" class="pz-nav-icon" />
            <span>Meus negócios</span>
          </a>
        )}
        <div id="sidebarWorkspaceWrapper" class="pz-sidebar-ws-wrapper" ref={workspaceRoot}>
          <WorkspaceSelector {...props.workspace} />
        </div>
        <nav id="verticalMenuDropdown" aria-label="Menu principal" ref={menu}>
          {props.zones.map((zone, index) => (
            <Fragment key={zone.id}>
              {index > 0 && (
                <hr class="pz-nav-group-divider border-0" data-nav-zone-divider={zone.id} />
              )}
              <div class="contents" data-nav-zone={zone.id}>
                {zone.items.map(navItem)}
              </div>
            </Fragment>
          ))}
        </nav>
        <p
          id="onboardingRefreshNotice"
          class={`pz-field-hint${props.notice ? '' : ' hidden'}`}
          role="status"
          aria-live="polite"
        >
          {props.notice}
        </p>
        <div class="hidden">
          <div id="topBusinessNameBadge">Meu negócio</div>
          <div id="businessSubtitle">{props.businessSubtitle}</div>
        </div>
        <div class="pz-sidebar-footer">
          <button
            id="sidebarCollapseTrigger"
            type="button"
            class="pz-icon-button pz-sidebar-collapse"
            aria-label={sidebarLabel}
            aria-expanded={!props.collapsed}
            aria-controls="verticalMenuDropdown"
            title={sidebarLabel}
            onClick={props.onCollapse}
          >
            <span class="pz-sidebar-mode-icon" aria-hidden="true" />
          </button>
        </div>
        <div class="pz-topbar-title">
          <button
            id="verticalMenuTrigger"
            type="button"
            class="pz-icon-button pz-menu-toggle"
            aria-label="Abrir navegação"
            aria-expanded={props.mobileOpen}
            aria-controls="verticalMenuContainer"
            ref={mobileTrigger}
            onClick={props.onToggleMobile}
          >
            <PazoIcon name="menu" />
          </button>
          <span id="selectedMenuLabel" class="pz-page-title" aria-hidden="true">
            {props.workspace.selected?.name || props.title}
          </span>
        </div>
      </aside>
    </>
  );
}

export function mountSidebar() {
  const root = dashboardMounts.sidebarRoot;
  if (!root) return;
  effect(() => {
    const hasWorkspace = isWorkspaceSelected();
    // A Conta não tem menu lateral: a barra superior dela leva aos negócios.
    document.body.classList.toggle('pz-account-level', !hasWorkspace);
    if (!hasWorkspace) {
      mountScreen(root, null);
      return;
    }
    const teamMember = isTeamMember();
    const visibility = sidebarVisibility.value;
    const page = sidebarPage.value;
    const access = currentAccess.value;
    const canManage = visibility?.canManage ?? currentUser.value?.canManageWorkspace === true;
    const isTeam = teamStructure.value === 'team';
    const zones = buildWorkspaceSidebarZones({
      presetId: access?.preset_id,
      nicheTemplate: access?.niche_template ?? null,
      addons: access?.addons,
      modules: access?.modules,
      isTeam,
      canManage,
    });
    const vertical = access?.vertical && isVerticalId(access.vertical) ? access.vertical : null;
    const template = vertical
      ? resolveNicheTemplate(vertical, access?.niche_template ?? null)
      : undefined;
    mountScreen(
      root,
      <Sidebar
        workspace={{
          workspaces: availableWorkspaces.value,
          selected: currentSidebarWorkspace(),
          open: sidebarWorkspaceOpen.value,
          toggle: () => {
            sidebarWorkspaceOpen.value = !sidebarWorkspaceOpen.value;
          },
          select: (slug) => {
            // Troca pelo seletor é entrada genérica (sem carregar lastNavHash).
            void navigateToWorkspace(slug);
          },
          close: closeWorkspaceDropdown,
        }}
        zones={zones}
        title={page?.title || (teamMember ? 'Conversas' : 'Início')}
        businessSubtitle={
          access ? template?.label || (access.modules?.health ? 'Saúde' : 'Negócio') : ''
        }
        currentTab={page?.tab || ''}
        hiddenTabs={visibility?.hiddenTabs || new Set()}
        teamMember={teamMember}
        userSlug={dashboardContext?.userSlug || currentUser.value?.slug}
        collapsed={sidebarCollapsed.value}
        mobileOpen={sidebarMobileOpen.value}
        pendingPayments={sidebarPendingPayments.value}
        pendingAttendance={sidebarPendingAttendance.value}
        notice={sidebarOnboardingNotice.value}
        settingsWarning={sidebarSettingsWarning.value}
        onTab={(tab) => {
          void selectNavigationTab(tab);
        }}
        onLeaveWorkspace={(href) => {
          void confirmPendingEdits({ leavingWorkspace: true }).then((ok) => {
            if (!ok) return;
            stopPolling();
            location.assign(href);
          });
        }}
        onCollapse={toggleSidebarCollapse}
        onToggleMobile={toggleVerticalMenu}
        onCloseMobile={closeVerticalMenu}
      />,
    );
  });
}
