import { signal } from '@preact/signals';
import { apiFetch } from './fetch';
import { dashboardContext } from './context';
import { currentUser, sidebarWorkspaceOpen } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { renderHtml, html, raw } from '../html';
import { icon } from '../../shared/icons';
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
export const canCreateWorkspace = signal(dashboardContext?.portal?.kind !== 'team');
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
    const emptyEl = document.getElementById('overviewEmptyState');
    const contentEl = document.getElementById('overviewContent');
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
  const hash = sectionHash || (workspace?.role === 'member' ? '#conversas' : '#regras');
  const target = workspacePage(targetSlug, hash);
  if (target) location.assign(target);
}

function workspacePage(slug?: string | null, hash = '') {
  const userSlug = dashboardContext?.userSlug || currentUser.value?.slug;
  return userSlug && slug
    ? `/${encodeURIComponent(userSlug)}/${encodeURIComponent(slug)}${hash}`
    : '';
}

export function openCreateWorkspaceModal() {
  const modal = document.querySelector<HTMLDialogElement>('#modalCreateWorkspace');
  if (!modal) return;
  const errorBox = document.getElementById('createWsErrorMessage');
  if (errorBox) errorBox.classList.add('hidden');
  document.getElementById('createWsPlanLink')?.classList.add('hidden');
  const nameInput = document.getElementById('newWorkspaceName');
  if (nameInput instanceof HTMLInputElement) {
    nameInput.value = '';
  }
  if (!modal.open) modal.showModal();
}

export function closeCreateWorkspaceModal() {
  document.querySelector<HTMLDialogElement>('#modalCreateWorkspace')?.close();
}

export async function handleCreateWorkspaceSubmit(event?: Event) {
  if (event) event.preventDefault();
  const btnEl = document.getElementById('btnSubmitCreateWorkspace');
  const btn = btnEl instanceof HTMLButtonElement ? btnEl : null;
  const nameEl = document.getElementById('newWorkspaceName');
  const nameInput = nameEl instanceof HTMLInputElement ? nameEl : null;
  const planEl = document.getElementById('createWsPlanLink');
  const planLink = planEl instanceof HTMLAnchorElement ? planEl : null;
  const errorBox = document.getElementById('createWsErrorMessage');
  const errorText = document.getElementById('createWsErrorText');

  const name = (nameInput?.value || '').trim();
  const modules = { agenda: true, tracking: true, crm: true, followup: false, health: false };
  planLink?.classList.add('hidden');

  if (name.length < 2 || name.length > 120) {
    if (errorBox && errorText) {
      errorText.textContent = 'O nome do negócio deve ter entre 2 e 120 caracteres.';
      errorBox.classList.remove('hidden');
    }
    return;
  }

  if (errorBox) errorBox.classList.add('hidden');
  if (btn) {
    btn.disabled = true;
    renderHtml(
      btn,
      html`${raw(icon('spinner', 'h-4 w-4 motion-safe:animate-spin'))}<span>Criando...</span>`,
    );
  }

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
        const destination = workspacePage(ownWorkspace?.slug, '#plan');
        if (planLink && destination) {
          planLink.href = destination;
          planLink.classList.remove('hidden');
        }
      }
      throw new Error(data.error || 'Não foi possível criar o negócio.');
    }
    closeCreateWorkspaceModal();
    showToast('Negócio criado com sucesso!', 'emerald');
    await loadSidebarWorkspaces();
    if (data.workspace?.slug) navigateToWorkspace(data.workspace.slug, '#workspace-settings');
  } catch (err) {
    if (errorBox && errorText) {
      errorText.textContent = err instanceof Error ? err.message : 'Erro ao criar negócio.';
      errorBox.classList.remove('hidden');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      renderHtml(btn, html`<span>Criar negócio</span>`);
    }
  }
}
