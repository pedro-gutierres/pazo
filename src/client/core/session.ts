import { loadOnboarding, renderOnboarding } from '../onboarding-page';
import { runConfirmedAction } from '../confirmation-ui';
import { apiFetch } from './fetch';
import { dashboardContext } from './context';
import { agendaHooks } from './agenda-hooks';
import { currentUser, currentAccess } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { syncConnectionStatus, revealAccountEntry } from './navigation';
import { isWorkspaceSelected, loadSidebarWorkspaces } from './workspaces';
import { showToast } from './feedback';
import { initTheme } from './theme';
import { normalizeDashboardHash, navigationTabFromHash, selectNavigationTab } from './router';
import { startServerClockSync } from './clock';
import { startPolling } from './polling';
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
    if (res.status === 401) {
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
      const nameEl = document.getElementById('topUserName');
      const emailEl = document.getElementById('topUserEmail');

      if (nameEl) nameEl.textContent = data.user.name || 'Sua conta';
      const accountName = document.getElementById('headerAccountName');
      if (accountName)
        accountName.textContent = (data.user.name || 'Sua conta')
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .join(' ')
          .toLocaleUpperCase('pt-BR');
      if (emailEl) emailEl.textContent = data.user.email || '';
      return true;
    }
    throw new Error('Resposta inválida ao consultar a conta.');
  } catch (err) {
    currentUser.value = null;
    syncConnectionStatus(isWorkspaceSelected(), false, true);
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
  selectNavigationTab(instagramReturn ? 'instagram-conexao' : tab);
  revealAccountEntry();
  syncWorkspaceGatingUI();
  if (onboardingRefreshIntervalRef.value) clearInterval(onboardingRefreshIntervalRef.value);
  onboardingRefreshIntervalRef.value = setInterval(() => {
    if (document.hidden || !isWorkspaceSelected()) return;
    void loadOnboarding({ background: true });
    if (document.body.dataset.view === 'agenda') void agendaHooks.loadAppointments();
  }, 30000);
}

// 7. LOGOUT
export async function handleLogout() {
  await runConfirmedAction(
    {
      title: 'Sair da conta?',
      action: 'Sair da conta',
      opener: document.getElementById('accountMenuTrigger'),
    },
    async () => {
      try {
        const response = await apiFetch('/api/auth/logout', { method: 'POST' });
        if (!response.ok) throw new Error();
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
