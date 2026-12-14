import { loadOnboarding, renderOnboarding } from '../onboarding/onboarding-page';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { apiFetch, handleRevokedResponse } from './fetch';
import { dashboardContext } from './context';
import { agendaHooks } from './agenda-hooks';
import { clearWorkspaceMemory, currentUser, currentAccess } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { revealAccountEntry } from './navigation';
import { connectionCheckFailed } from './header-state';
import { isWorkspaceSelected, loadSidebarWorkspaces } from './workspaces';
import { showToast } from './feedback';
import { initTheme } from './theme';
import { normalizeDashboardHash, navigationTabFromHash, selectNavigationTab } from './router';
import { startServerClockSync } from './clock';
import { startPolling, stopPolling } from './polling';
import { clearAllPendingEdits } from './pending-edits';
import { reportError } from './report';

export const onboardingRefreshIntervalRef: { value: ReturnType<typeof setInterval> | null } = {
  value: null,
};

// 3. INICIALIZAÇÃO GERAL
export async function loadCurrentUser() {
  try {
    const workspaceSlug = dashboardContext?.workspaceSlug;
    const options =
      typeof workspaceSlug === 'string'
        ? { headers: { 'X-Workspace-Slug': workspaceSlug } }
        : undefined;
    const res = await apiFetch('/api/auth/me', options);
    if (res.status === 401 || res.status === 403) {
      const errData = (await res.json().catch(() => null)) as { code?: string } | null;
      stopPolling();
      clearAllPendingEdits();
      clearWorkspaceMemory();
      if (handleRevokedResponse(res.status, errData?.code, Boolean(workspaceSlug))) return false;
      if (res.status === 403 && errData?.code) return false;
      window.location.href = '/login';
      return false;
    }
    if (!res.ok) throw new Error('Falha ao consultar a conta (' + res.status + ').');
    const data = await res.json();
    if (data?.user) {
      currentUser.value = data.user;
      if (data.portal && dashboardContext) {
        dashboardContext.portal = data.portal;
      }
      currentAccess.value = data.access || null;
      if (data.access) renderOnboarding();
      syncWorkspaceGatingUI();
      return true;
    }
    throw new Error('Resposta inválida ao consultar a conta.');
  } catch (err) {
    currentUser.value = null;
    connectionCheckFailed.value = true;
    reportError('Erro ao carregar usuário logado:', err);
    showToast(
      'Não foi possível carregar sua conta. Recarregue a página para tentar novamente.',
      'rose',
    );
    return false;
  }
}

export async function init() {
  initTheme();
  normalizeDashboardHash();

  const ok = await loadCurrentUser();
  if (!ok) return;
  startServerClockSync();
  await loadSidebarWorkspaces();
  if (isWorkspaceSelected()) {
    if (currentAccess.value?.can_read_history) startPolling();
  }
  const tab = navigationTabFromHash();
  const instagramReturn =
    !location.hash &&
    isWorkspaceSelected() &&
    new URLSearchParams(location.search).has('instagram_connection');
  selectNavigationTab(instagramReturn ? 'conexoes/instagram' : tab);
  revealAccountEntry();
  syncWorkspaceGatingUI();
  if (onboardingRefreshIntervalRef.value) clearInterval(onboardingRefreshIntervalRef.value);
  onboardingRefreshIntervalRef.value = setInterval(() => {
    if (document.hidden || !isWorkspaceSelected()) return;
    void loadOnboarding({ background: true });
    if (document.body.dataset.view === 'agenda') void agendaHooks.loadAppointments();
  }, 30000);
  if (dashboardContext.portal?.kind === 'team') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !currentUser.value) return;
      if (isWorkspaceSelected()) void loadOnboarding({ background: true });
      else void loadCurrentUser();
    });
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void loadCurrentUser();
  });
}

// 7. LOGOUT
export async function handleLogout(opener?: HTMLElement | null) {
  await runConfirmedAction(
    {
      title: 'Sair da conta?',
      action: 'Sair da conta',
      opener,
    },
    async () => {
      try {
        const response = await apiFetch('/api/auth/logout', { method: 'POST' });
        if (!response.ok) throw new Error();
        stopPolling();
        clearAllPendingEdits();
        clearWorkspaceMemory();
        const accountSlug = dashboardContext?.userSlug;
        if (accountSlug) {
          try {
            sessionStorage.removeItem('pazo_support_open:' + accountSlug);
            sessionStorage.removeItem('pazo_support_selection:' + accountSlug);
          } catch {}
        }
        window.location.href = '/login';
      } catch {
        showToast('Não foi possível sair da conta. Tente novamente.', 'rose');
      }
    },
  );
}
