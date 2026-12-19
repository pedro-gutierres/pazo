import { dashboardMounts } from '../dashboard/mounts';
import { effect } from '@preact/signals';
import { h } from 'preact';
import { loadBusinessConfig, setBusinessWorkspaceMeta } from './business-page';
import { type AccountActions, AccountScreen } from './account-screen';
import { mountScreen } from '../components';
import { profileRoutes } from '../../account/profile-contract';
import { workspaceRoutes } from '../../account/workspace-contract';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import { showToast } from '../core/feedback';
import { isTeamPortal, selectNavigationTab } from '../core/router';
import { registerScreen } from '../core/screens';
import { parseIsoDate } from '../core/clock';
import { handleLogoutEverywhere } from '../core/session';
import { loadDelivery } from './business-delivery';
import { loadReceipts } from './business-receipts';
import { currentUser } from '../core/state';
import '../channels/whatsapp-connect';
import '../channels/instagram-connect';
import { reportError } from '../core/report';

export async function loadWorkspaceSettingsView() {
  try {
    const { workspace } = await callApi(workspaceRoutes.details, {
      fallbackError: 'Erro ao carregar dados do negócio',
    });
    setBusinessWorkspaceMeta({
      name: workspace.name || '',
      presetId: workspace.preset_id ?? null,
      services: workspace.vertical !== 'store',
      vertical: workspace.vertical,
      nicheTemplate: workspace.niche_template ?? null,
      addons: workspace.addons,
    });
  } catch (error) {
    if (!(error instanceof ApiError)) {
      reportError('Erro ao carregar configurações do negócio:', error);
      showToast('Erro de conexão ao carregar negócio', 'rose');
    } else if (error.status === 401) {
      window.location.href = '/login';
    } else if (error.status === 403) {
      showToast('Você não tem acesso às configurações deste negócio.', 'amber');
      selectNavigationTab('conversas', { replace: true });
    } else {
      showToast(error.message, 'rose');
    }
  }
}

/** A recusa do servidor já vem explicada; o resto é falha de conexão. */
const explain = (error: unknown, offline: string) =>
  error instanceof ApiError ? error : new Error(offline);

const accountActions: AccountActions = {
  async saveName(name) {
    const saved = await callApi(profileRoutes.updateName, {
      body: { name },
      fallbackError: 'Não foi possível salvar seu nome.',
    }).catch((error: unknown) => {
      throw explain(error, 'Sem conexão. Tente salvar de novo.');
    });
    if (currentUser.value) currentUser.value = { ...currentUser.value, name: saved.name };
    showToast('Nome atualizado.', 'emerald');
  },
  async sendEmailCode(email, currentPassword) {
    await callApi(profileRoutes.requestEmailCode, {
      body: { email, currentPassword },
      fallbackError: 'Não foi possível enviar o código.',
    }).catch((error: unknown) => {
      throw explain(error, 'Sem conexão. Tente enviar de novo.');
    });
    showToast('Código enviado.', 'emerald');
  },
  async confirmEmail(email, code) {
    const saved = await callApi(profileRoutes.updateEmail, {
      body: { email, code },
      fallbackError: 'Não foi possível trocar o e-mail.',
    }).catch((error: unknown) => {
      throw explain(error, 'Sem conexão. Tente confirmar de novo.');
    });
    if (currentUser.value) currentUser.value = { ...currentUser.value, email: saved.email };
    showToast('E-mail atualizado.', 'emerald');
  },
  async savePassword(currentPassword, newPassword) {
    await callApi(profileRoutes.updatePassword, {
      body: { currentPassword, newPassword },
      fallbackError: 'Não foi possível alterar a senha.',
    }).catch((error: unknown) => {
      throw explain(error, 'Erro de conexão ao alterar a senha.');
    });
    showToast('Senha atualizada.', 'emerald');
  },
  logoutEverywhere: (opener) => void handleLogoutEverywhere(opener),
};

/** "dezembro de 2026" */
const monthOf = (date: string | undefined) =>
  parseIsoDate(date)?.toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Sao_Paulo',
  }) ?? '';

const account = dashboardMounts.accountSettingsRoot;
function drawAccount() {
  if (account)
    mountScreen(
      account,
      h(AccountScreen, {
        name: currentUser.value?.name ?? '',
        email: currentUser.value?.email ?? '',
        since: monthOf(currentUser.value?.createdAt),
        ownAccount: !isTeamPortal(),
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
  await Promise.all([loadReceipts(), loadDelivery()]);
});
