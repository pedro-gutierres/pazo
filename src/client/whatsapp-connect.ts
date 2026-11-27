import type { ClinicWhatsAppStatus } from '../shared/types';

let clinicWhatsappState: ClinicWhatsAppStatus | null = null;
let canManageWorkspaceState = false;

let esMetaSdkPromise: Promise<void> | null = null;
let esInitializedAppId: string | null = null;
let esListenerAttached = false;
let esSessionPayload: { waba_id: string | null; phone_number_id: string | null } = { waba_id: null, phone_number_id: null };
let esPendingAuthCode: string | null = null;
let esExchangeStarted = false;
let esGraceTimer: ReturnType<typeof setTimeout> | null = null;
let esBusy = false;
let esNotice = '';

async function loadClinicSettingsView() {
  try {
    const res = await fetch('/api/clinic/whatsapp/status');
    if (res.status === 401) { window.location.href = '/login'; return; }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Não foi possível consultar o WhatsApp.');
    clinicWhatsappState = data.whatsapp;
    canManageWorkspaceState = Boolean(data.canManageWorkspace);
    esNotice = '';
    renderWhatsappSettingsCard();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Não foi possível consultar o WhatsApp.';
    const noticeEl = document.getElementById('settingsWhatsappNotice');
    if (noticeEl) noticeEl.textContent = message;
    const connectBtn = document.getElementById('btnLaunchEmbeddedSignup') as HTMLButtonElement | null;
    if (connectBtn) connectBtn.disabled = true;
    showToast(message, 'rose');
  }
}

function renderWhatsappSettingsCard() {
  const wa = clinicWhatsappState;
  if (!wa) return;

  const statusEl = document.getElementById('settingsWhatsappStatus');
  const noticeEl = document.getElementById('settingsWhatsappNotice');
  const connectBtn = document.getElementById('btnLaunchEmbeddedSignup') as HTMLButtonElement | null;
  const disconnectBtn = document.getElementById('btnDisconnectWhatsapp') as HTMLButtonElement | null;

  const es = wa.embedded_signup;
  const esEnabled = Boolean(es?.enabled);
  const needsReconnect = Boolean(wa.configured && (wa.health_status === 'disconnected' || wa.health_status === 'error'));
  const connected = Boolean(wa.configured && !needsReconnect);

  if (statusEl) {
    if (connected) {
      const details = [wa.display_phone_number, wa.verified_name].filter(Boolean).join(' · ');
      statusEl.textContent = details ? 'Conectado · ' + details : 'Conectado';
    } else if (needsReconnect) {
      statusEl.textContent = 'Reconexão necessária';
    } else {
      statusEl.textContent = 'Desconectado';
    }
  }

  if (connectBtn) {
    connectBtn.textContent = esBusy
      ? 'Aguardando janela da Meta…'
      : needsReconnect ? 'Reconectar com a Meta' : 'Conectar com a Meta';
    connectBtn.hidden = connected;
    connectBtn.disabled = esBusy || !canManageWorkspaceState || !esEnabled;
  }

  if (disconnectBtn) {
    disconnectBtn.hidden = !(wa.configured && canManageWorkspaceState);
    disconnectBtn.disabled = esBusy;
  }

  if (noticeEl) {
    if (esNotice) {
      noticeEl.textContent = esNotice;
    } else if (!canManageWorkspaceState) {
      noticeEl.textContent = 'Somente o responsável pela conta pode conectar ou desconectar o número.';
    } else if (!esEnabled && !connected) {
      noticeEl.textContent = 'A conexão com o WhatsApp está indisponível neste ambiente.';
    } else if (needsReconnect) {
      noticeEl.textContent = 'Reconecte o número para voltar a receber e enviar mensagens.';
    } else {
      noticeEl.textContent = '';
    }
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
      reject(new Error('Tempo esgotado ao carregar o SDK da Meta (connect.facebook.net).'));
    }, 12000);

    const finishInit = () => {
      clearTimeout(timeout);
      try {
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

    window.fbAsyncInit = finishInit;
    if (!document.getElementById('facebook-jssdk')) {
      const js = document.createElement('script');
      js.id = 'facebook-jssdk';
      js.async = true;
      js.defer = true;
      js.crossOrigin = 'anonymous';
      js.src = 'https://connect.facebook.net/pt_BR/sdk.js';
      js.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('Não foi possível baixar o SDK da Meta. Verifique bloqueadores de anúncio/popup.'));
      };
      document.head.appendChild(js);
    }
  });

  return esMetaSdkPromise;
}

function handleMetaEmbeddedMessage(event: MessageEvent) {
  if (!/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/i.test(event.origin || '')) {
    return;
  }

  let data = event.data;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return; }
  }
  if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return;

  if (
    data.event === 'FINISH' ||
    data.event === 'FINISH_ONLY_WABA' ||
    data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'
  ) {
    const payload = data.data || {};
    if (payload.waba_id) esSessionPayload.waba_id = String(payload.waba_id);
    if (payload.phone_number_id) esSessionPayload.phone_number_id = String(payload.phone_number_id);

    if (esPendingAuthCode && !esExchangeStarted) {
      if (esGraceTimer) clearTimeout(esGraceTimer);
      void completeEmbeddedSignupExchange(esPendingAuthCode);
    }
  } else if (data.event === 'CANCEL') {
    esBusy = false;
    esNotice = 'Conexão cancelada.';
    renderWhatsappSettingsCard();
  } else if (data.event === 'ERROR') {
    esBusy = false;
    esNotice = data.data?.error_message || 'Não foi possível concluir a conexão com a Meta.';
    renderWhatsappSettingsCard();
  }
}

async function completeEmbeddedSignupExchange(code: string) {
  if (esExchangeStarted) return;
  esExchangeStarted = true;
  esNotice = 'Concluindo conexão com a Meta…';
  renderWhatsappSettingsCard();

  try {
    const res = await fetch('/api/clinic/whatsapp/embedded-signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code,
        waba_id: esSessionPayload.waba_id,
        phone_number_id: esSessionPayload.phone_number_id,
      }),
    });
    const data = await res.json();

    if (!res.ok || !data.success) {
      esNotice = data.error || 'Não foi possível concluir a conexão.';
      showToast(esNotice, 'rose');
      return;
    }

    if (data.whatsapp) {
      clinicWhatsappState = data.whatsapp;
      applyCommercialLocks();
    }

    const webhookFailed = data.steps?.webhookSubscribed === false;
    esNotice = webhookFailed
      ? 'A Meta não confirmou o recebimento de mensagens. Tente conectar novamente.'
      : 'WhatsApp conectado.';
    showToast(esNotice, webhookFailed ? 'amber' : 'emerald');
    await window.loadOnboarding?.();
  } catch {
    esNotice = 'Erro de conexão ao concluir a autorização com a Meta.';
    showToast(esNotice, 'rose');
  } finally {
    esBusy = false;
    renderWhatsappSettingsCard();
  }
}

async function launchMetaEmbeddedSignup() {
  if (!canManageWorkspaceState || esBusy) return;
  const es = clinicWhatsappState?.embedded_signup;
  if (!es || !es.enabled || !es.app_id || !es.config_id) {
    showToast('A conexão com o WhatsApp está indisponível neste ambiente.', 'amber');
    return;
  }

  if (!esListenerAttached) {
    window.addEventListener('message', handleMetaEmbeddedMessage);
    esListenerAttached = true;
  }

  esSessionPayload = { waba_id: null, phone_number_id: null };
  esPendingAuthCode = null;
  esExchangeStarted = false;
  if (esGraceTimer) clearTimeout(esGraceTimer);

  esBusy = true;
  esNotice = 'Abrindo janela da Meta…';
  renderWhatsappSettingsCard();

  try {
    await ensureMetaSdkLoaded(es.app_id, es.graph_version);
  } catch (err) {
    esBusy = false;
    esNotice = err instanceof Error ? err.message : 'Não foi possível carregar o SDK da Meta.';
    showToast(esNotice, 'rose');
    renderWhatsappSettingsCard();
    return;
  }

  window.FB.login(
    (response: { authResponse?: { code?: string } } | null) => {
      if (response?.authResponse?.code) {
        esPendingAuthCode = response.authResponse.code;
        if (esSessionPayload.waba_id && esSessionPayload.phone_number_id) {
          void completeEmbeddedSignupExchange(esPendingAuthCode);
        } else {
          esGraceTimer = setTimeout(() => {
            if (esPendingAuthCode && !esExchangeStarted) {
              void completeEmbeddedSignupExchange(esPendingAuthCode);
            }
          }, 1400);
        }
      } else {
        esBusy = false;
        esNotice = 'Conexão cancelada.';
        renderWhatsappSettingsCard();
      }
    },
    {
      config_id: es.config_id,
      response_type: 'code',
      override_default_response_type: true,
      extras: {
        setup: {},
        sessionInfoVersion: '3',
      },
    }
  );
}

async function handleDisconnectWhatsApp() {
  if (!canManageWorkspaceState || esBusy) return;
  const opener = document.getElementById('btnDisconnectWhatsapp') || undefined;
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Desconectar o WhatsApp?',
      message: 'O atendimento automático será interrompido até reconectar.',
      action: 'Desconectar WhatsApp',
      danger: true,
      opener,
    },
    async () => {
      esBusy = true;
      renderWhatsappSettingsCard();
      try {
        const res = await fetch('/api/clinic/whatsapp/disconnect', { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.success) {
          showToast(data.error || 'Erro ao desconectar WhatsApp.', 'rose');
          return;
        }
        if (data.whatsapp) {
          clinicWhatsappState = data.whatsapp;
          applyCommercialLocks();
        }
        esNotice = 'WhatsApp desconectado.';
        showToast(esNotice, 'emerald');
        await window.loadOnboarding?.();
      } catch {
        showToast('Erro de conexão ao desconectar.', 'rose');
      } finally {
        esBusy = false;
        renderWhatsappSettingsCard();
      }
    }
  );
}

export {
  loadClinicSettingsView,
  renderWhatsappSettingsCard,
  ensureMetaSdkLoaded,
  handleMetaEmbeddedMessage,
  completeEmbeddedSignupExchange,
  launchMetaEmbeddedSignup,
  handleDisconnectWhatsApp,
};
