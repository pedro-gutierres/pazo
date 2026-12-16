import { signal } from '@preact/signals';
import type { WhatsAppSettingsState } from './whatsapp-settings';
import { sidebarPage } from '../core/state';
import { applyCommercialLocks, loadOnboarding } from '../onboarding/onboarding-page';
import { showToast } from '../core/feedback';
import { runConfirmedAction } from '../ui/confirmation-ui';
import {
  type WhatsAppSignupFailure,
  whatsappConnectRoutes,
} from '../../channels/whatsapp/whatsapp-signup-contract';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import type { WhatsAppConnectionStatus } from '../../shared/types';

let whatsappConnectionState: WhatsAppConnectionStatus | null = null;
let canManageWorkspaceState = false;
let canConnectOAuthState = true;

let esMetaSdkPromise: Promise<void> | null = null;
let esInitializedAppId: string | null = null;
let esListenerAttached = false;
interface MetaSignupSession {
  phone_number_id: string;
  messaging_account_ids: string[];
  is_on_biz_app: boolean;
}
let esSessionPayload: MetaSignupSession | null = null;
let esAttemptId: string | null = null;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let esPendingAuthCode: string | null = null;
let esExchangeStarted = false;
let esGraceTimer: ReturnType<typeof setTimeout> | null = null;
let esBusy = false;
let esNotice = '';
let statusError = false;
const settings = signal<WhatsAppSettingsState>({
  connection: 'Verificando conexão…',
  notice: '',
  connectLabel: 'Conectar WhatsApp',
  connectDisabled: true,
  connected: false,
  pending: false,
  busy: false,
  canDisconnect: false,
  canRevealPin: false,
  sync: '',
  demoRecipientEnd: '',
  demoPending: false,
  demoResult: '',
  pinOpen: false,
  pinPending: false,
  pinNotice: '',
});

function updateSettings(update: Partial<WhatsAppSettingsState>) {
  settings.value = { ...settings.value, ...update };
}

async function loadBusinessSettingsView() {
  updateSettings({ demoRecipientEnd: '' });
  try {
    const data = await callApi(whatsappConnectRoutes.status, {
      fallbackError: 'Não foi possível consultar o WhatsApp.',
    });
    whatsappConnectionState = data.whatsapp;
    canManageWorkspaceState = data.canManageWorkspace;
    canConnectOAuthState = data.canConnectOAuth;
    updateSettings({ demoRecipientEnd: data.reviewDemo?.recipientEnd || '' });
    statusError = false;
    esNotice = '';
    renderWhatsappSettingsCard();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      window.location.href = '/login';
      return;
    }
    const message =
      error instanceof Error ? error.message : 'Não foi possível consultar o WhatsApp.';
    statusError = true;
    esNotice = message;
    renderWhatsappSettingsCard();
    showToast(message, 'rose');
  }
}

function renderWhatsappSettingsCard() {
  const wa = whatsappConnectionState;
  if (!wa) {
    updateSettings({ notice: esNotice, connectDisabled: true });
    return;
  }
  const esEnabled = Boolean(wa.embedded_signup?.enabled);
  const pending = Boolean(wa.pending_signup_id);
  const needsReconnect = Boolean(
    wa.configured && (wa.health_status === 'disconnected' || wa.health_status === 'error'),
  );
  const connected = Boolean(wa.configured && !needsReconnect);
  const connectedLabel =
    wa.connection_mode === 'coexistence' ? 'Conectado com Coexistência' : 'Conectado';
  const notice =
    esNotice ||
    (!canManageWorkspaceState
      ? 'Somente o responsável pela conta pode conectar ou desconectar o número.'
      : !canConnectOAuthState && !connected
        ? 'A conexão inicial do WhatsApp com a Meta deve ser feita pelo titular no painel principal (pazo.dev).'
        : !esEnabled && !connected
          ? 'A conexão com o WhatsApp está indisponível neste ambiente.'
          : pending
            ? 'Continue a conexão para concluir a configuração na Meta.'
            : needsReconnect
              ? 'Reconecte o número para voltar a receber e enviar mensagens.'
              : '');
  updateSettings({
    connection: connected
      ? [connectedLabel, wa.display_phone_number, wa.verified_name].filter(Boolean).join(' · ')
      : needsReconnect
        ? 'Reconexão necessária'
        : 'Desconectado',
    notice,
    connectLabel: esBusy
      ? 'Aguardando janela da Meta…'
      : pending
        ? 'Continuar conexão'
        : needsReconnect
          ? 'Reconectar WhatsApp'
          : 'Conectar WhatsApp',
    connected,
    pending,
    busy: esBusy,
    connectDisabled:
      esBusy || statusError || !canManageWorkspaceState || !canConnectOAuthState || !esEnabled,
    canRevealPin: Boolean(wa.can_reveal_pin),
    canDisconnect: Boolean(wa.configured && canManageWorkspaceState),
  });
  renderSyncStatus(wa);
}

function renderSyncStatus(wa: WhatsAppConnectionStatus) {
  clearTimeout(syncTimer);
  const labels: Record<string, string> = {
    pending: 'Aguardando início',
    requesting: 'Solicitando à Meta',
    syncing: 'Importando',
    complete: 'Importação concluída',
    declined: 'Compartilhamento recusado',
    failed: 'Falha na importação',
    canceled: 'Importação interrompida',
  };
  const sync = wa.sync ?? [];
  const description = sync
    .map((item) => {
      const name = item.kind === 'history' ? 'Histórico' : 'Contatos';
      return (
        name +
        ' · ' +
        (labels[item.status] ?? '') +
        (item.status === 'syncing' && item.progress ? ' ' + item.progress + '%' : '')
      );
    })
    .join('  |  ');
  updateSettings({ sync: description });
  if (sync.some((item) => ['pending', 'requesting', 'syncing'].includes(item.status))) {
    syncTimer = setTimeout(async () => {
      if (sidebarPage.value?.view !== 'viewConnections' || esBusy) return;
      try {
        const { whatsapp } = await callApi(whatsappConnectRoutes.status);
        if (whatsappConnectionState === wa && !esBusy) {
          whatsappConnectionState = whatsapp;
          renderWhatsappSettingsCard();
        }
      } catch {
        if (whatsappConnectionState === wa) renderSyncStatus(wa);
      }
    }, 8000);
  }
}

function ensureMetaSdkLoaded(appId: string, graphVersion?: string) {
  if (window.FB && esInitializedAppId === appId) {
    return Promise.resolve();
  }
  if (esMetaSdkPromise && esInitializedAppId === appId) {
    return esMetaSdkPromise;
  }

  esInitializedAppId = appId;
  esMetaSdkPromise = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      document.getElementById('facebook-jssdk')?.remove();
      reject(new Error('Tempo esgotado ao carregar o SDK da Meta (connect.facebook.net).'));
    }, 12000);

    const finishInit = () => {
      clearTimeout(timeout);
      try {
        if (!window.FB) {
          reject(new Error('SDK da Meta não disponível após carregamento.'));
          return;
        }
        window.FB.init({
          appId,
          autoLogAppEvents: true,
          xfbml: true,
          version: graphVersion || 'v26.0',
        });
        resolve();
      } catch (err) {
        reject(err);
      }
    };

    if (window.FB) {
      finishInit();
      return;
    }

    const loading = document.getElementById('facebook-jssdk');
    if (loading) {
      // O script já está a caminho (outro pedido o criou): espera ele terminar de carregar.
      loading.addEventListener('load', finishInit, { once: true });
    } else {
      const js = document.createElement('script');
      js.id = 'facebook-jssdk';
      js.onload = finishInit;
      js.async = true;
      js.defer = true;
      js.crossOrigin = 'anonymous';
      js.src = 'https://connect.facebook.net/pt_BR/sdk.js';
      js.onerror = () => {
        clearTimeout(timeout);
        js.remove();
        reject(
          new Error(
            'Não foi possível baixar o SDK da Meta. Verifique bloqueadores de anúncio/popup.',
          ),
        );
      };
      document.head.appendChild(js);
    }
  });

  return esMetaSdkPromise;
}

function stopSignup(message: string) {
  clearTimeout(esGraceTimer ?? undefined);
  esAttemptId = null;
  esSessionPayload = null;
  esPendingAuthCode = null;
  esBusy = false;
  esNotice = message;
  renderWhatsappSettingsCard();
}

function handleMetaEmbeddedMessage(event: MessageEvent) {
  if (
    !esAttemptId ||
    esExchangeStarted ||
    !/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/i.test(event.origin || '')
  )
    return;
  let data = event.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return;
    }
  }
  if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;
  if (data.event === 'CANCEL' || data.event === 'ERROR') {
    stopSignup(
      data.event === 'CANCEL'
        ? 'Conexão cancelada.'
        : 'Não foi possível concluir a conexão com a Meta.',
    );
    return;
  }
  if (data.event !== 'FINISH' && data.event !== 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') return;
  const payload = data.data;
  if (
    !payload ||
    typeof payload.phone_number_id !== 'string' ||
    !Array.isArray(payload.messaging_account_ids) ||
    typeof payload.is_on_biz_app !== 'boolean'
  ) {
    stopSignup('A Meta não retornou os dados do cadastro v5. Abra a conexão novamente.');
    return;
  }
  esSessionPayload = {
    phone_number_id: payload.phone_number_id,
    messaging_account_ids: payload.messaging_account_ids,
    is_on_biz_app: payload.is_on_biz_app,
  };
  if (esPendingAuthCode)
    void completeEmbeddedSignupExchange(esAttemptId, esPendingAuthCode, esSessionPayload);
}

async function completeEmbeddedSignupExchange(
  attemptId: string,
  code?: string,
  session?: MetaSignupSession,
) {
  if (esExchangeStarted) return;
  clearTimeout(esGraceTimer ?? undefined);
  esExchangeStarted = true;
  esBusy = true;
  esNotice = 'Concluindo conexão com a Meta…';
  renderWhatsappSettingsCard();
  try {
    const data = await callApi(whatsappConnectRoutes.finishSignup, {
      body: { attempt_id: attemptId, code, ...session },
      fallbackError: 'Não foi possível concluir a conexão.',
    });
    whatsappConnectionState = data.whatsapp;
    applyCommercialLocks();
    esNotice = 'WhatsApp conectado.';
    showToast(esNotice, 'emerald');
    await loadOnboarding();
  } catch (error) {
    if (error instanceof ApiError) {
      const failure = error.payload as WhatsAppSignupFailure | null;
      if (whatsappConnectionState)
        whatsappConnectionState.pending_signup_id = failure?.pending_signup_id ?? null;
      esNotice = error.message;
      showToast(esNotice, 'rose');
      return;
    }
    try {
      whatsappConnectionState = (await callApi(whatsappConnectRoutes.status)).whatsapp;
    } catch {}
    esNotice = 'A conexão foi interrompida. Confira o status e tente novamente.';
    showToast(esNotice, 'rose');
  } finally {
    esAttemptId = null;
    esPendingAuthCode = null;
    esSessionPayload = null;
    esExchangeStarted = false;
    esBusy = false;
    renderWhatsappSettingsCard();
  }
}

export type WhatsAppConnectOptions = {
  intent?: 'add' | 'reconnect';
  channelAccountId?: number;
  expectedConnectionVersion?: number;
};

export type WhatsAppDisconnectTarget = {
  channelAccountId: number;
  expectedConnectionVersion: number;
  label?: string;
};

async function launchMetaEmbeddedSignup(options?: WhatsAppConnectOptions) {
  if (!canManageWorkspaceState || !canConnectOAuthState || esBusy) return;
  const es = whatsappConnectionState?.embedded_signup;
  if (!es?.enabled || !es.app_id || !es.config_id) {
    showToast('A conexão com o WhatsApp está indisponível neste ambiente.', 'amber');
    return;
  }
  if (!options?.intent && whatsappConnectionState?.pending_signup_id) {
    await completeEmbeddedSignupExchange(whatsappConnectionState.pending_signup_id);
    return;
  }
  if (!esListenerAttached) {
    window.addEventListener('message', handleMetaEmbeddedMessage);
    esListenerAttached = true;
  }
  esBusy = true;
  esNotice = 'Abrindo janela da Meta…';
  renderWhatsappSettingsCard();
  try {
    const [{ attempt_id: attemptId }] = await Promise.all([
      callApi(whatsappConnectRoutes.startSignup, {
        body: options?.intent ? options : undefined,
        fallbackError: 'Não foi possível iniciar a conexão.',
      }),
      ensureMetaSdkLoaded(es.app_id, es.graph_version).catch((error) => {
        esMetaSdkPromise = null;
        esInitializedAppId = null;
        throw error;
      }),
    ]);
    esAttemptId = attemptId;
    if (!window.FB) throw new Error('SDK da Meta indisponível no momento.');
    window.FB.login(
      (response: { authResponse?: { code?: string } } | null) => {
        if (esAttemptId !== attemptId) return;
        const code = response?.authResponse?.code;
        if (!code) {
          stopSignup('Conexão cancelada.');
          return;
        }
        esPendingAuthCode = code;
        if (esSessionPayload)
          void completeEmbeddedSignupExchange(attemptId, code, esSessionPayload);
        else
          esGraceTimer = setTimeout(
            () =>
              stopSignup('A Meta não confirmou o número selecionado. Tente conectar novamente.'),
            6000,
          );
      },
      {
        config_id: es.config_id,
        response_type: 'code',
        override_default_response_type: true,
        extras: { version: 'v5' },
      },
    );
  } catch (error) {
    stopSignup(error instanceof Error ? error.message : 'Não foi possível iniciar a conexão.');
    showToast(esNotice, 'rose');
  }
}

let pinView = 0;

function openWhatsAppPin() {
  if (whatsappConnectionState?.can_reveal_pin) updateSettings({ pinOpen: true });
}

function closeWhatsAppPin() {
  pinView++;
  updateSettings({ pinOpen: false, pinPending: false, pinNotice: '' });
}

async function submitPinPassword(currentPassword: string) {
  if (settings.value.pinPending || !settings.value.pinOpen) return;
  const view = ++pinView;
  updateSettings({ pinPending: true, pinNotice: 'Verificando senha…' });
  try {
    const { pin } = await callApi(whatsappConnectRoutes.revealPin, { body: { currentPassword } });
    if (view === pinView) updateSettings({ pinNotice: 'PIN do WhatsApp · ' + pin });
  } catch (error) {
    if (view === pinView)
      updateSettings({
        pinNotice:
          error instanceof ApiError
            ? error.message
            : 'Não foi possível consultar o PIN. Tente novamente.',
      });
  } finally {
    if (view === pinView) updateSettings({ pinPending: false });
  }
}

async function handleDisconnectWhatsApp(
  opener?: HTMLButtonElement,
  target?: WhatsAppDisconnectTarget,
) {
  if (!canManageWorkspaceState || esBusy) return;
  const targetLabel = target?.label ? ` (${target.label})` : '';
  await runConfirmedAction(
    {
      title: `Desconectar o WhatsApp${targetLabel}?`,
      message: target
        ? 'As conversas desse número saem da lista ativa, sem apagar o histórico. O atendimento automático dele será interrompido.'
        : whatsappConnectionState?.has_registration_pin
          ? 'Guarde o PIN do WhatsApp antes de desconectar. O atendimento automático será interrompido.'
          : 'O atendimento automático será interrompido até reconectar.',
      action: 'Desconectar WhatsApp',
      danger: true,
      opener,
    },
    async () => {
      esBusy = true;
      renderWhatsappSettingsCard();
      try {
        const data = await callApi(whatsappConnectRoutes.disconnect, {
          body: target && {
            channelAccountId: target.channelAccountId,
            expectedConnectionVersion: target.expectedConnectionVersion,
          },
          fallbackError: 'Erro ao desconectar WhatsApp.',
        });
        whatsappConnectionState = data.whatsapp;
        applyCommercialLocks();
        esNotice = 'WhatsApp desconectado.';
        showToast(esNotice, 'emerald');
        await loadOnboarding();
      } catch (error) {
        showToast(
          error instanceof ApiError ? error.message : 'Erro de conexão ao desconectar.',
          'rose',
        );
      } finally {
        esBusy = false;
        renderWhatsappSettingsCard();
      }
    },
  );
}

async function sendReviewDemo() {
  if (settings.value.demoPending) return;
  updateSettings({ demoPending: true, demoResult: 'Enviando mensagem de teste…' });
  try {
    const { messageId } = await callApi(whatsappConnectRoutes.reviewDemo, {
      fallbackError: 'Não foi possível confirmar o envio.',
    });
    updateSettings({
      demoResult:
        'Envio aceito pela Meta. Confira a entrega no histórico. ID da mensagem: ' + messageId,
    });
  } catch (error) {
    const refused = error instanceof ApiError ? error : null;
    const metaCode = (refused?.payload as { code?: unknown } | null | undefined)?.code;
    updateSettings({
      demoResult: refused
        ? refused.message + (Number.isInteger(metaCode) ? ` Código da Meta: ${metaCode}.` : '')
        : 'Não foi possível confirmar o envio. Tente novamente em instantes.',
    });
  } finally {
    updateSettings({ demoPending: false });
  }
}

const whatsappSettingsActions = {
  onConnect: (options?: WhatsAppConnectOptions) => {
    void launchMetaEmbeddedSignup(options);
  },
  onDisconnect: (opener: HTMLButtonElement, target?: WhatsAppDisconnectTarget) => {
    void handleDisconnectWhatsApp(opener, target);
  },
  onOpenPin: openWhatsAppPin,
  onClosePin: closeWhatsAppPin,
  onPinPassword: (password: string) => {
    void submitPinPassword(password);
  },
  onDemo: () => {
    void sendReviewDemo();
  },
};

export {
  settings as whatsappSettingsState,
  whatsappSettingsActions,
  loadBusinessSettingsView,
  renderWhatsappSettingsCard,
  ensureMetaSdkLoaded,
  handleMetaEmbeddedMessage,
  completeEmbeddedSignupExchange,
  launchMetaEmbeddedSignup,
  handleDisconnectWhatsApp,
  openWhatsAppPin,
};
