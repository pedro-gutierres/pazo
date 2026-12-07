import { dashboardMounts } from '../dashboard/mounts';
import { signal } from '@preact/signals';
import { apiFetch } from './fetch';
import { dashboardContext } from './context';
import { currentUser, sidebarWorkspaceOpen } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { showToast } from './feedback';
import { reportError } from './report';

// =========================================================================
// GESTÃO DINÂMICA DE WORKSPACES & SELETOR DO MENU LATERAL
// =========================================================================
export type SidebarWorkspace = Pick<
  import('../../shared/types').WorkspaceSummary,
  'id' | 'slug' | 'name' | 'is_owner' | 'role' | 'team_structure'
>;
export const availableWorkspaces = signal<SidebarWorkspace[] | null>(null);
export let hasTeamDirectory = false;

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
    hasTeamDirectory = data.hasTeamDirectory === true;
    if (data.userSlug && dashboardContext) {
      dashboardContext.userSlug = data.userSlug;
    }
    syncWorkspaceGatingUI();
    const empty = (availableWorkspaces.value?.length ?? 0) === 0;
    const emptyEl = dashboardMounts.overviewEmptyState;
    const contentEl = dashboardMounts.overviewContent;
    if (emptyEl) emptyEl.hidden = !empty;
    if (contentEl) contentEl.hidden = empty;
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
  const target = workspacePage(targetSlug, hash);
  if (target) location.assign(target);
}

function workspacePage(slug?: string | null, hash = '') {
  const userSlug = dashboardContext?.userSlug || currentUser.value?.slug;
  return userSlug && slug
    ? `/${encodeURIComponent(userSlug)}/${encodeURIComponent(slug)}${hash}`
    : '';
}

const closedDialog = { open: false, name: '', error: '', planUrl: '', pending: false };
export const createWorkspaceDialog = signal(closedDialog);

export function openCreateWorkspaceModal() {
  if (createWorkspaceDialog.value.pending) return;
  createWorkspaceDialog.value = { ...closedDialog, open: true };
}

export function closeCreateWorkspaceModal() {
  if (createWorkspaceDialog.value.open)
    createWorkspaceDialog.value = { ...createWorkspaceDialog.value, open: false };
}

export async function handleCreateWorkspaceSubmit() {
  const dialog = createWorkspaceDialog.value;
  if (!dialog.open || dialog.pending) return;
  const name = dialog.name.trim();
  if (name.length < 2 || name.length > 120) {
    createWorkspaceDialog.value = {
      ...dialog,
      error: 'O nome do negócio deve ter entre 2 e 120 caracteres.',
      planUrl: '',
    };
    return;
  }
  createWorkspaceDialog.value = { ...dialog, error: '', planUrl: '', pending: true };
  const modules = { agenda: true, tracking: true, crm: true, followup: false, health: false };
  let planUrl = '';
  try {
    const res = await apiFetch('/api/workspaces', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, modules }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 403 && data.code === 'WORKSPACE_LIMIT_REACHED') {
        await loadSidebarWorkspaces();
        const active = currentSidebarWorkspace();
        const ownWorkspace = active?.is_owner
          ? active
          : availableWorkspaces.value?.find((ws) => ws.is_owner);
        planUrl = workspacePage(ownWorkspace?.slug, '#plan');
      }
      throw new Error(data.error || 'Não foi possível criar o negócio.');
    }
    closeCreateWorkspaceModal();
    showToast('Negócio criado com sucesso!', 'emerald');
    await loadSidebarWorkspaces();
    if (data.workspace?.slug) navigateToWorkspace(data.workspace.slug, '#workspace-settings');
  } catch (error) {
    createWorkspaceDialog.value = {
      ...createWorkspaceDialog.value,
      error: error instanceof Error ? error.message : 'Erro ao criar negócio.',
      planUrl,
    };
  } finally {
    createWorkspaceDialog.value = { ...createWorkspaceDialog.value, pending: false };
  }
}
