import { dashboardMounts } from '../dashboard/mounts';
import { effect } from '@preact/signals';
import { Fragment } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { accountOverviewPath } from '../../shared/dashboard-navigation';
import { mountScreen } from '../components/mount';
import { PazoIcon } from '../components/pazo-icon';
import {
  bindSidebarNavigation,
  closeVerticalMenu,
  toggleSidebarCollapse,
  toggleVerticalMenu,
} from './navigation';
import { isTeamPortal, isTeamMember, lastNavHash, selectNavigationTab } from './router';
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
} from './state';
import {
  availableWorkspaces,
  closeWorkspaceDropdown,
  currentSidebarWorkspace,
  isWorkspaceSelected,
  navigateToWorkspace,
  openCreateWorkspaceModal,
} from './workspaces';
import { WorkspaceSelector, type WorkspaceSelectorProps } from './workspace-selector';
import { sidebarSections, type SidebarItem } from './sidebar-items';

type SidebarProps = {
  workspace: WorkspaceSelectorProps;
  title: string;
  businessSubtitle: string;
  currentTab: string;
  hiddenTabs: ReadonlySet<string>;
  hasWorkspace: boolean;
  teamPortal: boolean;
  teamMember: boolean;
  canManage: boolean;
  userSlug: string | undefined;
  collapsed: boolean;
  mobileOpen: boolean;
  pendingPayments: number;
  pendingAttendance: number;
  notice: string;
  settingsWarning: string;
  onTab: (tab: string) => void;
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

  const navItem = ({ tab, label, icon: name }: SidebarItem) => {
    const channel = name === 'whatsapp' || name === 'instagram' ? name : undefined;
    const isSettings = tab === 'workspace-settings';
    const warning = isSettings && props.settingsWarning;
    return (
      <button
        key={tab}
        type="button"
        id={isSettings ? 'workspaceSettingsIconBtn' : undefined}
        class="pz-nav-item"
        data-nav-tab={tab}
        data-channel-admin={channel ? '' : undefined}
        data-channel-theme={channel}
        hidden={props.hiddenTabs.has(tab) || Boolean(channel && !props.canManage)}
        aria-current={props.currentTab === tab ? 'page' : undefined}
        aria-label={warning ? `${label} — ${warning}` : label}
        title={warning || (channel ? undefined : label)}
        onClick={() => props.onTab(tab)}
      >
        <PazoIcon name={name} class={channel ? 'pz-nav-icon pz-nav-channel-icon' : 'pz-nav-icon'} />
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
          aria-label={props.teamMember ? 'Pazo, Conversas' : 'Pazo, Visão geral'}
          onClick={(event) => {
            if (props.teamMember) {
              event.preventDefault();
              props.onTab('conversas');
            }
          }}
        >
          <span class="pz-brand-mark" aria-hidden="true" />
          <span class="pz-brand-name">pazo</span>
        </a>
        {navItem({ tab: 'overview', label: 'Visão geral', icon: 'overview' })}
        {!props.teamPortal && navItem({ tab: 'equipe', label: 'Equipe', icon: 'team' })}
        <hr class="pz-nav-divider border-0" />
        <div id="sidebarWorkspaceWrapper" class="pz-sidebar-ws-wrapper" ref={workspaceRoot}>
          <WorkspaceSelector {...props.workspace} />
        </div>
        <nav
          id="verticalMenuDropdown"
          aria-label="Menu principal"
          hidden={!props.hasWorkspace}
          ref={menu}
        >
          {sidebarSections.map((section, index) => (
            <Fragment key={section[0]?.tab}>
              {index > 0 && (
                <hr
                  class="pz-nav-group-divider border-0"
                  data-channel-admin
                  hidden={!props.canManage}
                />
              )}
              {section.map(navItem)}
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
            {props.title}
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
    const teamPortal = isTeamPortal();
    const teamMember = isTeamMember();
    const hasWorkspace = isWorkspaceSelected();
    const visibility = sidebarVisibility.value;
    const page = sidebarPage.value;
    mountScreen(
      root,
      <Sidebar
        workspace={{
          workspaces: availableWorkspaces.value,
          selected: currentSidebarWorkspace(),
          open: sidebarWorkspaceOpen.value,
          canCreate: !teamPortal,
          toggle: () => {
            sidebarWorkspaceOpen.value = !sidebarWorkspaceOpen.value;
          },
          select: (slug) => {
            const view = document.body.dataset.view;
            const sectionHash =
              isWorkspaceSelected() && view && !['unavailable', 'equipe', 'account'].includes(view)
                ? lastNavHash
                : '';
            navigateToWorkspace(slug, sectionHash);
          },
          create: () => {
            closeWorkspaceDropdown();
            openCreateWorkspaceModal();
          },
        }}
        title={page?.title || (teamMember ? 'Conversas' : hasWorkspace ? 'Regras' : 'Visão geral')}
        businessSubtitle={
          currentAccess.value
            ? currentAccess.value.modules?.health
              ? 'Saúde'
              : 'Negócio'
            : 'Seu espaço no Pazo'
        }
        currentTab={page?.tab || (!hasWorkspace ? 'overview' : '')}
        hasWorkspace={hasWorkspace}
        hiddenTabs={
          visibility?.hiddenTabs ||
          new Set([
            'equipe',
            ...(teamMember ? ['overview'] : []),
            ...(hasWorkspace
              ? sidebarSections
                  .flat()
                  .filter((item) => item.tab !== 'conversas')
                  .map((item) => item.tab)
              : []),
          ])
        }
        teamPortal={teamPortal}
        teamMember={teamMember}
        canManage={visibility?.canManage ?? !hasWorkspace}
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
        onCollapse={toggleSidebarCollapse}
        onToggleMobile={toggleVerticalMenu}
        onCloseMobile={closeVerticalMenu}
      />,
    );
  });
}
