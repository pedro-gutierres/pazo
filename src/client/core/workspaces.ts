import { apiFetch } from './fetch';
import { dashboardContext } from './context';
import { currentUser } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { renderHtml, html, raw } from '../html';
import { icon } from '../../shared/icons';
import { showToast } from './feedback';
import { reportError } from './report';

// =========================================================================
// GESTÃO DINÂMICA DE WORKSPACES & SELETOR DO MENU LATERAL
// =========================================================================
type SidebarWorkspace = Pick<
  import('../../shared/types').WorkspaceSummary,
  'id' | 'slug' | 'name' | 'is_owner' | 'role' | 'team_structure'
>;
export let availableWorkspaces: SidebarWorkspace[] | null = null;
let currentActiveWorkspace: SidebarWorkspace | null = null;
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
    availableWorkspaces = data.workspaces;
    hasTeamDirectory = data.hasTeamDirectory === true;
    if (data.userSlug && dashboardContext) {
      dashboardContext.userSlug = data.userSlug;
    }
    syncWorkspaceGatingUI();
    renderSidebarWorkspaces();
    const empty = (availableWorkspaces?.length ?? 0) === 0;
    const emptyEl = document.getElementById('overviewEmptyState');
    const contentEl = document.getElementById('overviewContent');
    if (emptyEl) emptyEl.hidden = !empty;
    if (contentEl) contentEl.hidden = empty;
  } catch (err) {
    reportError('Falha ao carregar negócios:', err, 'debug');
  }
}

function renderSidebarWorkspaces() {
  const currentSlug = dashboardContext?.workspaceSlug || '';
  currentActiveWorkspace = currentSlug
    ? (availableWorkspaces?.find((ws) => ws.slug === currentSlug || ws.id === currentSlug) ?? null)
    : null;

  const labelEl = document.getElementById('sidebarWsLabel');
  const iconEl = document.getElementById('sidebarWsIcon');

  if (labelEl) {
    if (currentActiveWorkspace) {
      labelEl.textContent = currentActiveWorkspace.name || 'Meu negócio';
      renderHtml(iconEl, raw(icon('workspace-active', 'pz-nav-icon')));
    } else {
      labelEl.textContent = 'Selecione um negócio';
      renderHtml(iconEl, raw(icon('workspace', 'pz-nav-icon')));
    }
  }

  const workspaceName = document.getElementById('homeWorkspaceName');
  if (workspaceName) workspaceName.textContent = currentActiveWorkspace?.name || 'Meu negócio';

  const list = document.getElementById('sidebarWorkspacesList');
  if (!list) return;
  const workspaces = availableWorkspaces ?? [];
  renderHtml(
    list,
    workspaces.length
      ? html`${workspaces.map((ws) => {
          const isCurrent = currentActiveWorkspace === ws;
          return html`<button
            type="button"
            class="pz-ws-option${isCurrent ? ' is-selected' : ''}"
            data-workspace-slug="${ws.slug || ws.id}"
          >
            <span class="min-w-0 flex-1 truncate">${ws.name}</span>
            ${isCurrent ? raw(icon('check')) : ''}
          </button>`;
        })}`
      : html`<p class="pz-ws-empty">Nenhum negócio encontrado.</p>`,
  );
}

export function toggleWorkspaceDropdown(event?: Event) {
  if (event) event.stopPropagation();
  const dropdown = document.getElementById('sidebarWorkspaceDropdown');
  const chevron = document.getElementById('sidebarWsChevron');
  if (!dropdown) return;
  const isCurrentlyOpen = !dropdown.classList.contains('hidden');
  dropdown.classList.toggle('hidden', isCurrentlyOpen);
  if (chevron) chevron.style.transform = isCurrentlyOpen ? 'rotate(0deg)' : 'rotate(180deg)';
  document
    .getElementById('sidebarWorkspaceBtn')
    ?.setAttribute('aria-expanded', String(!isCurrentlyOpen));
}

export function closeWorkspaceDropdown() {
  const dropdown = document.getElementById('sidebarWorkspaceDropdown');
  if (dropdown && !dropdown.classList.contains('hidden')) {
    dropdown.classList.add('hidden');
    const chevron = document.getElementById('sidebarWsChevron');
    if (chevron) chevron.style.transform = 'rotate(0deg)';
    document.getElementById('sidebarWorkspaceBtn')?.setAttribute('aria-expanded', 'false');
  }
}

export function navigateToWorkspace(targetSlug: string, sectionHash = '') {
  closeWorkspaceDropdown();
  const workspace = availableWorkspaces?.find(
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

export function triggerCreateWorkspaceFromSidebar(event?: Event) {
  if (event) event.stopPropagation();
  closeWorkspaceDropdown();
  openCreateWorkspaceModal();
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
        const ownWorkspace = currentActiveWorkspace?.is_owner
          ? currentActiveWorkspace
          : availableWorkspaces?.find((ws) => ws.is_owner);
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
