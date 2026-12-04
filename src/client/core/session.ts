import { agendaHooks } from './agenda-hooks';
import { coreState } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { syncConnectionStatus, revealAccountEntry } from './navigation';
import { isWorkspaceSelected, loadSidebarWorkspaces } from './workspaces';
import { showToast } from './feedback';
import { initTheme } from './theme';
import { normalizeDashboardHash, navigationTabFromHash, selectNavigationTab } from './router';
import { startServerClockSync } from './clock';
import { startPolling } from './polling';

export const onboardingRefreshIntervalRef = { value: null };

// 3. INICIALIZAÇÃO GERAL
export async function loadCurrentUser() {
  try {
    const workspaceSlug = window.__PAZO_CONTEXT__?.workspaceSlug;
    const options =
      typeof workspaceSlug === 'string'
        ? { headers: { 'X-Workspace-Slug': workspaceSlug } }
        : undefined;
    const res = await fetch('/api/auth/me', options);
    if (res.status === 401) {
      window.location.href = '/login';
      return false;
    }
    if (!res.ok) throw new Error('Falha ao consultar a conta (' + res.status + ').');
    const data = await res.json();
    if (data?.user) {
      coreState.currentUser = data.user;
      if (data.portal && window.__PAZO_CONTEXT__) {
        window.__PAZO_CONTEXT__.portal = data.portal;
      }
      window.currentAccess = data.access || null;
      if (data.access && typeof window.renderOnboarding === 'function') window.renderOnboarding();
      syncWorkspaceGatingUI();
      const nameEl = document.getElementById('topUserName');
      const emailEl = document.getElementById('topUserEmail');

      if (nameEl) nameEl.innerText = data.user.name || 'Sua conta';
      const accountName = document.getElementById('headerAccountName');
      if (accountName)
        accountName.textContent = (data.user.name || 'Sua conta')
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .join(' ')
          .toLocaleUpperCase('pt-BR');
      if (emailEl) emailEl.innerText = data.user.email || '';
      const accountEmail = document.getElementById('accountEmail');
      if (accountEmail) accountEmail.value = data.user.email || '';
      return true;
    }
    throw new Error('Resposta inválida ao consultar a conta.');
  } catch (err) {
    coreState.currentUser = null;
    syncConnectionStatus(isWorkspaceSelected(), false, true);
    console.error('Erro ao carregar usuário logado:', err);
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
    if (window.currentAccess?.can_read_history) startPolling();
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
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Sair da conta?',
      action: 'Sair da conta',
      opener: document.getElementById('accountMenuTrigger'),
    },
    async () => {
      try {
        const response = await fetch('/api/auth/logout', { method: 'POST' });
        if (!response.ok) throw new Error();
        const accountSlug = window.__PAZO_CONTEXT__?.userSlug;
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
