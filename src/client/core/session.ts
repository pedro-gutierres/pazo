import { loadOnboarding, renderOnboarding } from '../onboarding/onboarding-page';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { authRoutes } from '../../account/auth-contract';
import { callApi } from './api-client';
import { ApiError, handleRevokedResponse } from './fetch';
import { dashboardContext } from './context';
import { agendaHooks } from './agenda-hooks';
import { clearWorkspaceMemory, currentUser, currentAccess } from './state';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { revealAccountEntry } from './navigation';
import { connectionCheckFailed } from './header-state';
import { isWorkspaceSelected, loadSidebarWorkspaces } from './workspaces';
import { showToast } from './feedback';
import { openRequestedScreen } from './router';
import { startServerClockSync } from './clock';
import { startPolling, stopPolling } from './polling';
import { clearAllPendingEdits } from './pending-edits';
import { reportError } from './report';

export const onboardingRefreshIntervalRef: { value: ReturnType<typeof setInterval> | null } = {
  value: null,
};

// 3. INICIALIZAÇÃO GERAL
export async function loadCurrentUser() {
  const { workspaceSlug } = dashboardContext;
  try {
    // Na Conta, o cabeçalho vai vazio de propósito: nenhum negócio está aberto.
    const { user, portal, access } = await callApi(authRoutes.session, {
      headers:
        typeof workspaceSlug === 'string' ? { 'X-Workspace-Slug': workspaceSlug } : undefined,
      fallbackError: 'Falha ao consultar a conta.',
    });
    currentUser.value = user;
    dashboardContext.portal = portal;
    currentAccess.value = access;
    if (access) renderOnboarding();
    syncWorkspaceGatingUI();
    return true;
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      stopPolling();
      clearAllPendingEdits();
      clearWorkspaceMemory();
      if (handleRevokedResponse(err.status, err.code, Boolean(workspaceSlug))) return false;
      if (err.status === 403 && err.code) return false;
      window.location.href = '/login';
      return false;
    }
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
  const ok = await loadCurrentUser();
  if (!ok) return;
  startServerClockSync();
  await loadSidebarWorkspaces();
  if (isWorkspaceSelected()) {
    if (currentAccess.value?.can_read_history) startPolling();
  }
  void openRequestedScreen();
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
async function leave(
  route: typeof authRoutes.logout | typeof authRoutes.logoutAll,
  confirmation: Parameters<typeof runConfirmedAction>[0],
) {
  await runConfirmedAction(confirmation, async () => {
    try {
      await callApi(route);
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
  });
}

export const handleLogout = (opener?: HTMLElement | null) =>
  leave(authRoutes.logout, { title: 'Sair da conta?', action: 'Sair da conta', opener });

export const handleLogoutEverywhere = (opener?: HTMLElement | null) =>
  leave(authRoutes.logoutAll, {
    title: 'Sair de todos os aparelhos?',
    message: 'Você vai precisar entrar de novo em cada um, inclusive neste.',
    action: 'Sair de todos',
    opener,
  });
