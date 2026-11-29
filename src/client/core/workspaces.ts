import { coreState } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { renderHtml, html } from '../html';
import { showToast } from './feedback';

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
  return (
    coreState.currentUser?.canManageWorkspace === true &&
    window.currentAccess?.modules?.followup === true
  );
}

export function isWorkspaceSelected() {
  const user =
    typeof coreState.currentUser !== 'undefined' && coreState.currentUser
      ? coreState.currentUser
      : window.currentUser || null;
  if (window.__PAZO_CONTEXT__ && typeof window.__PAZO_CONTEXT__.workspaceSlug === 'string') {
    if (window.__PAZO_CONTEXT__.workspaceSlug !== '') return true;
    if (!window.__PAZO_CONTEXT__.userSlug && user?.tenantId) return true;
    return false;
  }
  return Boolean(user?.activeWorkspaceSlug || user?.tenantId);
}

export async function loadSidebarWorkspaces() {
  try {
    const res = await fetch('/api/workspaces');
    if (!res.ok) throw new Error('Falha ao consultar os negócios (' + res.status + ').');
    const data = await res.json();
    if (!Array.isArray(data.workspaces))
      throw new Error('Resposta inválida ao consultar os negócios.');
    availableWorkspaces = data.workspaces;
    hasTeamDirectory = data.hasTeamDirectory === true;
    if (data.userSlug && window.__PAZO_CONTEXT__) {
      window.__PAZO_CONTEXT__.userSlug = data.userSlug;
    }
    syncWorkspaceGatingUI();
    renderSidebarWorkspaces();
    const empty = availableWorkspaces.length === 0;
    document.getElementById('overviewEmptyState').hidden = !empty;
    document.getElementById('overviewContent').hidden = empty;
  } catch (err) {
    console.debug('Falha ao carregar workspaces:', err);
  }
}

function renderSidebarWorkspaces() {
  const currentSlug = window.__PAZO_CONTEXT__?.workspaceSlug || '';
  currentActiveWorkspace = currentSlug
    ? (availableWorkspaces?.find((ws) => ws.slug === currentSlug || ws.id === currentSlug) ?? null)
    : null;

  const labelEl = document.getElementById('sidebarWsLabel');
  const iconEl = document.getElementById('sidebarWsIcon');

  if (labelEl) {
    if (currentActiveWorkspace) {
      labelEl.textContent = currentActiveWorkspace.name || 'Meu negócio';
      renderHtml(iconEl, html`<i class="fa-solid fa-cube text-[var(--pazo-accent)]"></i>`);
    } else {
      labelEl.textContent = 'Selecione um negócio';
      renderHtml(iconEl, html`<i class="fa-solid fa-layer-group"></i>`);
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
            class="pazo-workspace-option${isCurrent ? ' is-selected' : ''}"
            data-workspace-slug="${ws.slug || ws.id}"
          >
            <span class="min-w-0 flex-1 truncate">${ws.name}</span>
            ${isCurrent ? html`<i class="fa-solid fa-check" aria-hidden="true"></i>` : ''}
          </button>`;
        })}`
      : html`<p class="pazo-field-hint p-2">Nenhum negócio encontrado.</p>`,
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

function workspacePage(slug, hash = '') {
  const userSlug = window.__PAZO_CONTEXT__?.userSlug || coreState.currentUser?.slug;
  return userSlug && slug
    ? `/${encodeURIComponent(userSlug)}/${encodeURIComponent(slug)}${hash}`
    : '';
}

export function triggerCreateWorkspaceFromSidebar(event) {
  if (event) event.stopPropagation();
  closeWorkspaceDropdown();
  openCreateWorkspaceModal();
}

export function openCreateWorkspaceModal() {
  const modal = document.getElementById('modalCreateWorkspace');
  if (!modal) return;
  modal.classList.remove('hidden');
  const errorBox = document.getElementById('createWsErrorMessage');
  if (errorBox) errorBox.classList.add('hidden');
  document.getElementById('createWsPlanLink')?.classList.add('hidden');
  const nameInput = document.getElementById('newWorkspaceName');
  if (nameInput) {
    nameInput.value = '';
    setTimeout(() => nameInput.focus(), 80);
  }
}

export function closeCreateWorkspaceModal() {
  document.getElementById('modalCreateWorkspace')?.classList.add('hidden');
}

export async function handleCreateWorkspaceSubmit(event) {
  if (event) event.preventDefault();
  const btn = document.getElementById('btnSubmitCreateWorkspace');
  const nameInput = document.getElementById('newWorkspaceName');
  const planLink = document.getElementById('createWsPlanLink');
  const errorBox = document.getElementById('createWsErrorMessage');
  const errorText = document.getElementById('createWsErrorText');

  const name = (nameInput?.value || '').trim();
  const modules = { agenda: true, tracking: true, crm: true, followup: true, health: false };
  planLink?.classList.add('hidden');

  if (name.length < 2 || name.length > 120) {
    if (errorBox && errorText) {
      errorText.textContent = 'O nome do workspace deve ter entre 2 e 120 caracteres.';
      errorBox.classList.remove('hidden');
    }
    return;
  }

  if (errorBox) errorBox.classList.add('hidden');
  if (btn) {
    btn.disabled = true;
    renderHtml(btn, html`<i class="fa-solid fa-circle-notch fa-spin"></i><span>Criando...</span>`);
  }

  try {
    const res = await fetch('/api/workspaces', {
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
      throw new Error(data.error || 'Não foi possível criar o workspace.');
    }
    closeCreateWorkspaceModal();
    showToast('Workspace criado com sucesso!', 'emerald');
    await loadSidebarWorkspaces();
    if (data.workspace?.slug) navigateToWorkspace(data.workspace.slug, '#workspace-settings');
  } catch (err) {
    if (errorBox && errorText) {
      errorText.textContent = err.message || 'Erro ao criar workspace.';
      errorBox.classList.remove('hidden');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      renderHtml(btn, html`<span>Criar workspace</span>`);
    }
  }
}
