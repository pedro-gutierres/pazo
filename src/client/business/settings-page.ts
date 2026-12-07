import { dashboardMounts } from '../dashboard/mounts';
import { effect } from '@preact/signals';
import { h } from 'preact';
import { loadBusinessConfig, setBusinessWorkspaceMeta } from './business-page';
import { type AccountActions, AccountScreen } from './account-screen';
import { mountScreen } from '../components';
import { apiFetch } from '../core/fetch';
import { showToast } from '../core/feedback';
import { isTeamPortal, selectNavigationTab } from '../core/router';
import { registerScreen } from '../core/screens';
import { currentUser } from '../core/state';
import '../channels/whatsapp-connect';
import '../channels/instagram-connect';
import { reportError } from '../core/report';

export async function loadWorkspaceSettingsView() {
  try {
    const res = await apiFetch('/api/workspace/settings');
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (res.status === 403) {
      showToast('Você não tem acesso às configurações deste negócio.', 'amber');
      selectNavigationTab('chat');
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Erro ao carregar dados do negócio', 'rose');
      return;
    }
    const ws = data.workspace;
    setBusinessWorkspaceMeta({
      name: ws.name || '',
      health: ws.modules?.health === true,
      services: ws.vertical !== 'store',
      vertical: ws.vertical,
      nicheTemplate: ws.niche_template ?? null,
      addons: Array.isArray(ws.addons) ? ws.addons : undefined,
    });
  } catch (err) {
    reportError('Erro ao carregar configurações do negócio:', err);
    showToast('Erro de conexão ao carregar negócio', 'rose');
  }
}

const accountActions: AccountActions = {
  async saveEmail(email) {
    let res: Response;
    try {
      res = await apiFetch('/api/account/email', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      });
    } catch {
      throw new Error('Erro de conexão ao atualizar e-mail.');
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao atualizar e-mail.');
    if (currentUser.value) currentUser.value = { ...currentUser.value, email: data.email };
    showToast('E-mail atualizado.', 'emerald');
  },
  async savePassword(currentPassword, newPassword) {
    let res: Response;
    try {
      res = await apiFetch('/api/account/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
    } catch {
      throw new Error('Erro de conexão ao alterar a senha.');
    }
    const data = await res.json();
    if (!res.ok || !data.success)
      throw new Error(data.error || 'Não foi possível alterar a senha.');
    showToast('Senha atualizada.', 'emerald');
  },
  openAccountTeam() {
    selectNavigationTab('equipe');
  },
};

const account = dashboardMounts.accountSettingsRoot;
function drawAccount() {
  if (account)
    mountScreen(
      account,
      h(AccountScreen, {
        email: currentUser.value?.email ?? '',
        canEditEmail: !isTeamPortal(),
        actions: accountActions,
      }),
    );
}
if (account) {
  effect(drawAccount);
  registerScreen('account', drawAccount);
}
registerScreen('workspace-settings', async () => {
  await Promise.all([loadWorkspaceSettingsView(), loadBusinessConfig()]);
});
