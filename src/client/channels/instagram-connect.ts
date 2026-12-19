import { signal } from '@preact/signals';
import {
  type InstagramConnectionStatus,
  instagramConnectRoutes,
  type InstagramLinkedPage,
  type InstagramLogin,
} from '../../channels/instagram/instagram-connect-contract';
import type { InstagramSettingsState } from './instagram-settings';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { callApi } from '../core/api-client';
import { loadOnboarding } from '../onboarding/onboarding-page';

const unavailableMessage = 'A conexão com Instagram está indisponível neste ambiente.';
const failedMessage = 'Não foi possível conectar a conta. Tente novamente.';
const connectionMessages: Record<string, string> = {
  connected: 'Instagram conectado.',
  canceled: 'Conexão cancelada.',
  unavailable: unavailableMessage,
  select_one: 'Inicie novamente e compartilhe exatamente uma conta profissional do Instagram.',
  conflict: 'Este perfil já está vinculado a outro negócio.',
  identity_mismatch:
    'Você autorizou um perfil diferente do escolhido para reconectar. Para usar outro perfil, clique em Adicionar Instagram.',
  webhook_failed: 'A Meta não confirmou o recebimento de mensagens. Tente conectar novamente.',
  failed: failedMessage,
};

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

function showStatus(account: InstagramConnectionStatus) {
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
    logins: account.logins,
    connectDisabled: !canConnectOAuth || !account.configured,
  });
}

export async function loadInstagramStatus() {
  if (instagramState.value.busy) return;
  try {
    const data = await callApi(instagramConnectRoutes.status);
    canConnectOAuth = data.canConnectOAuth;
    showStatus(data.instagram);
    const page = data.instagram.linked_page;
    const pageWarning = page ? linkedPageWarnings[page] : undefined;
    const url = new URL(window.location.href);
    const result = url.searchParams.get('instagram_connection');
    if (result) {
      let notice =
        (Object.hasOwn(connectionMessages, result) ? connectionMessages[result] : undefined) ??
        failedMessage;
      if (result === 'connected' && pageWarning) notice += ' ' + pageWarning;
      patchState({ notice });
      url.searchParams.delete('instagram_connection');
      window.history.replaceState(null, '', url.pathname + url.search);
    } else if (!canConnectOAuth && data.instagram.status !== 'connected') {
      patchState({
        notice: 'Só quem criou a conta pode fazer a primeira conexão, entrando por pazo.dev.',
      });
    } else if (!data.instagram.configured) {
      patchState({ notice: unavailableMessage });
    } else if (data.instagram.status === 'error') {
      patchState({ notice: 'Reconecte a conta para voltar a receber e enviar mensagens.' });
    } else if (data.instagram.status === 'connected') {
      patchState({
        notice: pageWarning ?? '',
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

export type InstagramConnectOptions = {
  intent?: 'add' | 'reconnect';
  channelAccountId?: number;
  expectedConnectionVersion?: number;
  /** Volta para o Início depois do login da Meta. */
  returnTo?: 'inicio';
};

export type InstagramDisconnectTarget = {
  channelAccountId: number;
  expectedConnectionVersion: number;
  label?: string;
};

async function startConnection(login: InstagramLogin, options?: InstagramConnectOptions) {
  if (instagramState.value.busy) return;
  patchState({ busy: true, notice: '' });
  try {
    const data = await callApi(instagramConnectRoutes.start, {
      query: {
        login,
        intent: options?.intent,
        returnTo: options?.returnTo,
        channelAccountId: options?.channelAccountId,
        expectedConnectionVersion: options?.expectedConnectionVersion,
      },
      fallbackError: failedMessage,
    });
    window.location.assign(data.url);
  } catch (error) {
    patchState({
      notice: error instanceof Error ? error.message : failedMessage,
      busy: false,
    });
  }
}

async function disconnectInstagram(opener: HTMLButtonElement, target?: InstagramDisconnectTarget) {
  if (instagramState.value.busy) return;
  const targetLabel = target?.label ? ` (${target.label})` : '';
  await runConfirmedAction(
    {
      title: `Desconectar o Instagram${targetLabel}?`,
      message: target
        ? 'As conversas desse perfil saem da lista ativa, sem apagar o histórico. O atendimento dele será interrompido.'
        : 'O atendimento deste perfil pelo Pazo será interrompido.',
      action: 'Desconectar Instagram',
      danger: true,
      opener,
    },
    async () => {
      patchState({ busy: true });
      try {
        const data = await callApi(instagramConnectRoutes.disconnect, {
          body: target && {
            channelAccountId: target.channelAccountId,
            expectedConnectionVersion: target.expectedConnectionVersion,
          },
          fallbackError: 'Não foi possível desconectar o Instagram.',
        });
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

export const instagramSettingsState = instagramState;
export const instagramSettingsActions = {
  onConnect: (login: InstagramLogin, options?: InstagramConnectOptions) =>
    void startConnection(login, options),
  onDisconnect: (opener: HTMLButtonElement, target?: InstagramDisconnectTarget) =>
    void disconnectInstagram(opener, target),
};
