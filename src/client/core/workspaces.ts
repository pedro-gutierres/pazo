import { dashboardContext } from './context';
import { apiFetch } from './fetch';
import { reportError } from './report';
import { availableWorkspaces, currentUser, sidebarWorkspaceOpen } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';

// =========================================================================
// GESTÃO DINÂMICA DE WORKSPACES & SELETOR DO MENU LATERAL
// =========================================================================
export { availableWorkspaces, billingWorkspaceSlug, type SidebarWorkspace } from './state';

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
    const res = await apiFetch('/api/workspaces');
    if (!res.ok) throw new Error('Falha ao consultar os negócios (' + res.status + ').');
    const data = await res.json();
    if (!Array.isArray(data.workspaces))
      throw new Error('Resposta inválida ao consultar os negócios.');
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

export function navigateToWorkspace(targetSlug: string, sectionHash = '') {
  closeWorkspaceDropdown();
  const workspace = availableWorkspaces.value?.find(
    (item) => item.slug === targetSlug || item.id === targetSlug,
  );
  const hash = sectionHash || (workspace?.role === 'member' ? '#conversas' : '#atendimento');
  const target = workspaceHomeUrl(targetSlug, hash);
  if (target) location.assign(target);
}

/** Endereço de um negócio da conta, com a aba no `#`. */
export function workspaceHomeUrl(slug?: string | null, hash = '') {
  const userSlug = dashboardContext?.userSlug || currentUser.value?.slug;
  return userSlug && slug
    ? `/${encodeURIComponent(userSlug)}/${encodeURIComponent(slug)}${hash}`
    : '';
}
