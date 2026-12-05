import { effect, signal } from '@preact/signals';
import { h } from 'preact';
import {
  type InstagramLogin,
  InstagramSettings,
  type InstagramSettingsState,
} from './instagram-settings';
import { mountScreen } from '../components/mount';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { apiFetch } from '../core/fetch';
import { dashboardMounts } from '../dashboard/mounts';
import { loadOnboarding } from '../onboarding/onboarding-page';

const instagramBase = '/api/channels/instagram';
const unavailableMessage = 'A conexão com Instagram está indisponível neste ambiente.';
const failedMessage = 'Não foi possível conectar a conta. Tente novamente.';
const connectionMessages: Record<string, string> = {
  connected: 'Instagram conectado.',
  canceled: 'Conexão cancelada.',
  unavailable: unavailableMessage,
  select_one: 'Inicie novamente e compartilhe exatamente uma conta profissional do Instagram.',
  conflict: 'Este perfil já está vinculado ou o negócio já possui outra conta Instagram ativa.',
  webhook_failed: 'A Meta não confirmou o recebimento de mensagens. Tente conectar novamente.',
  failed: failedMessage,
};

type InstagramLinkedPage = 'shared' | 'not_shared' | 'not_requested' | 'unknown';

interface InstagramStatus {
  configured: boolean;
  status: 'connected' | 'disconnected' | 'error';
  username: string | null;
  display_name: string | null;
  logins?: InstagramLogin[];
  linked_page?: InstagramLinkedPage | null;
}

const linkedPageWarnings: Partial<Record<InstagramLinkedPage, string>> = {
  not_shared:
    'Nenhuma Página do Facebook foi compartilhada. Se sua conta do Instagram tiver Página vinculada, desconecte e conecte de novo pelo Facebook selecionando a Página; sem ela, as mensagens diretas podem não chegar.',
};

let canConnectOAuth = true;

const instagramState = signal<InstagramSettingsState>({
  status: 'Verificando conexão…',
  notice: '',
  connected: false,
  showChoice: false,
  logins: ['facebook', 'instagram'],
  connectDisabled: true,
  busy: false,
});

function patchState(next: Partial<InstagramSettingsState>) {
  instagramState.value = { ...instagramState.value, ...next };
}

function showStatus(account: InstagramStatus) {
  const profile = account.username
    ? '@' + account.username.replace(/^@/, '')
    : account.display_name;
  const status =
    account.status === 'connected'
      ? profile
        ? 'Conectado · ' + profile
        : 'Conectado'
      : account.status === 'error'
        ? 'Reconexão necessária'
        : 'Desconectado';
  patchState({
    status,
    connected: account.status === 'connected',
    showChoice: account.status !== 'connected',
    logins: account.logins ?? [],
    connectDisabled: !canConnectOAuth || !account.configured,
  });
}

export async function loadInstagramStatus() {
  if (!dashboardMounts.instagramSettingsRoot || instagramState.value.busy) return;
  try {
    const response = await apiFetch(instagramBase + '/status');
    if (!response.ok) throw new Error();
    const data = await response.json();
    canConnectOAuth = data.canConnectOAuth !== false;
    showStatus(data.instagram);
    const url = new URL(window.location.href);
    const result = url.searchParams.get('instagram_connection');
    if (result) {
      let notice =
        (Object.hasOwn(connectionMessages, result) ? connectionMessages[result] : undefined) ??
        failedMessage;
      const warning = linkedPageWarnings[data.instagram.linked_page as InstagramLinkedPage];
      if (result === 'connected' && warning) notice += ' ' + warning;
      patchState({ notice });
      url.searchParams.delete('instagram_connection');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } else if (!canConnectOAuth && data.instagram.status !== 'connected') {
      patchState({
        notice:
          'A conexão inicial do Instagram com a Meta deve ser feita pelo titular no painel principal (pazo.dev).',
      });
    } else if (!data.instagram.configured) {
      patchState({ notice: unavailableMessage });
    } else if (data.instagram.status === 'error') {
      patchState({ notice: 'Reconecte a conta para voltar a receber e enviar mensagens.' });
    } else if (data.instagram.status === 'connected') {
      patchState({
        notice: linkedPageWarnings[data.instagram.linked_page as InstagramLinkedPage] ?? '',
      });
    } else {
      patchState({ notice: '' });
    }
  } catch {
    patchState({
      notice: 'Não foi possível consultar o Instagram.',
      connectDisabled: true,
    });
  }
}

async function startConnection(login: InstagramLogin) {
  if (!dashboardMounts.instagramSettingsRoot || instagramState.value.busy) return;
  patchState({ busy: true, notice: '' });
  try {
    const response = await apiFetch(
      instagramBase + '/connect/start?login=' + encodeURIComponent(login),
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || failedMessage);
    window.location.assign(data.url);
  } catch (error) {
    patchState({
      notice: error instanceof Error ? error.message : failedMessage,
      busy: false,
    });
  }
}

async function disconnectInstagram(opener: HTMLButtonElement) {
  if (!dashboardMounts.instagramSettingsRoot || instagramState.value.busy) return;
  await runConfirmedAction(
    {
      title: 'Desconectar o Instagram?',
      message: 'O atendimento deste perfil pelo Pazo será interrompido.',
      action: 'Desconectar Instagram',
      danger: true,
      opener,
    },
    async () => {
      patchState({ busy: true });
      try {
        const response = await apiFetch(instagramBase + '/disconnect', { method: 'POST' });
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || 'Não foi possível desconectar o Instagram.');
        patchState({ busy: false, notice: 'Instagram desconectado.' });
        showStatus(data.instagram);
        await loadOnboarding();
      } catch (error) {
        patchState({
          notice:
            error instanceof Error ? error.message : 'Não foi possível desconectar o Instagram.',
        });
      } finally {
        patchState({ busy: false });
      }
    },
  );
}

if (typeof document !== 'undefined') {
  effect(() => {
    const root = dashboardMounts.instagramSettingsRoot;
    if (!root) return;
    mountScreen(
      root,
      h(InstagramSettings, {
        state: instagramState.value,
        onConnect: (login) => void startConnection(login),
        onDisconnect: (opener) => void disconnectInstagram(opener),
      }),
    );
  });
}
