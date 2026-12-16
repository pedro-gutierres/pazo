import { defaultWorkspaceTab, workspacePath } from '../../shared/dashboard-navigation';
import { dashboardContext } from './context';
import { workspaceRoutes } from '../../account/workspace-contract';
import { callApi } from './api-client';
import { confirmPendingEdits, hasPendingEdits } from './pending-edits';
import { stopPolling } from './polling';
import { reportError } from './report';
import { availableWorkspaces, currentUser, sidebarWorkspaceOpen } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';

// =========================================================================
// GESTÃO DINÂMICA DE WORKSPACES & SELETOR DO MENU LATERAL
// =========================================================================
export { availableWorkspaces, billingWorkspaceSlug, type SidebarWorkspace } from './state';

let switchingWorkspace = false;

export function followupAvailable() {
  return currentUser.value?.canManageWorkspace === true;
}

export function isWorkspaceSelected() {
  const user = currentUser.value;
  if (dashboardContext && typeof dashboardContext.workspaceSlug === 'string') {
    if (dashboardContext.workspaceSlug !== '') return true;
    if (!dashboardContext.userSlug && user?.tenantId) return true;
    return false;
  }
  return Boolean(user?.activeWorkspaceSlug || user?.tenantId);
}

export async function loadSidebarWorkspaces() {
  try {
    const data = await callApi(workspaceRoutes.list);
    availableWorkspaces.value = data.workspaces;
    if (data.userSlug && dashboardContext) {
      dashboardContext.userSlug = data.userSlug;
    }
    syncWorkspaceGatingUI();
  } catch (err) {
    reportError('Falha ao carregar negócios:', err, 'debug');
  }
}

export function currentSidebarWorkspace() {
  const slug = dashboardContext?.workspaceSlug;
  return availableWorkspaces.value?.find(
    (workspace) => workspace.slug === slug || workspace.id === slug,
  );
}

export function closeWorkspaceDropdown() {
  sidebarWorkspaceOpen.value = false;
}

function performWorkspaceNavigation(targetSlug: string, tab: string): boolean {
  const workspace = availableWorkspaces.value?.find(
    (item) => item.slug === targetSlug || item.id === targetSlug,
  );
  const target = workspaceHref(
    targetSlug,
    tab || defaultWorkspaceTab(workspace?.role !== 'member'),
  );
  if (!target) return false;
  stopPolling();
  location.assign(target);
  return true;
}

export function navigateToWorkspace(targetSlug: string, tab = ''): boolean | Promise<boolean> {
  closeWorkspaceDropdown();
  if (switchingWorkspace) return false;
  if (!tab && targetSlug === dashboardContext?.workspaceSlug) return false;
  if (!hasPendingEdits({ leavingWorkspace: true })) {
    return performWorkspaceNavigation(targetSlug, tab);
  }
  switchingWorkspace = true;
  return confirmPendingEdits({ leavingWorkspace: true })
    .then((canLeave) => (canLeave ? performWorkspaceNavigation(targetSlug, tab) : false))
    .finally(() => {
      switchingWorkspace = false;
    });
}

/** Endereço de uma tela de um negócio da conta. */
export function workspaceHref(slug: string, tab?: string) {
  const userSlug = dashboardContext?.userSlug || currentUser.value?.slug;
  return userSlug && slug ? workspacePath(userSlug, slug, tab) : '';
}
