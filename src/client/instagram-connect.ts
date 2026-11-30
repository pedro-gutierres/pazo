const instagramBase = '/api/channels/instagram';
const connectionMessages: Record<string, string> = {
  connected: 'Instagram conectado.',
  canceled: 'Conexão cancelada.',
  unavailable: 'A conexão com Instagram está indisponível neste ambiente.',
  select_one: 'Inicie novamente e compartilhe exatamente uma conta profissional do Instagram.',
  conflict: 'Este perfil já está vinculado ou o negócio já possui outra conta Instagram ativa.',
  webhook_failed: 'A Meta não confirmou o recebimento de mensagens. Tente conectar novamente.',
  failed: 'Não foi possível conectar a conta. Tente novamente.',
};

const connect = () =>
  document.getElementById('settingsInstagramConnect') as HTMLButtonElement | null;
const disconnect = () =>
  document.getElementById('settingsInstagramDisconnect') as HTMLButtonElement | null;
const notice = () => document.getElementById('settingsInstagramNotice');

interface InstagramStatus {
  configured: boolean;
  status: 'connected' | 'disconnected' | 'error';
  username: string | null;
  display_name: string | null;
}
let busy = false;
let canConnectOAuth = true;

function showStatus(account: InstagramStatus) {
  const label = document.getElementById('settingsInstagramStatus');
  const start = connect(),
    stop = disconnect();
  if (!label || !start || !stop) return;
  const profile = account.username
    ? '@' + account.username.replace(/^@/, '')
    : account.display_name;
  label.textContent =
    account.status === 'connected'
      ? profile
        ? 'Conectado · ' + profile
        : 'Conectado'
      : account.status === 'error'
        ? 'Reconexão necessária'
        : 'Desconectado';
  start.textContent =
    account.status === 'error'
      ? 'Reconectar com Instagram ou Facebook'
      : 'Conectar com Instagram ou Facebook';
  start.hidden = account.status === 'connected';
  start.disabled = busy || !canConnectOAuth || !account.configured;
  stop.hidden = account.status !== 'connected';
  stop.disabled = busy;
  const recovery = document.getElementById('settingsInstagramRecover');
  if (recovery) recovery.hidden = account.status !== 'connected';
}

export async function loadInstagramStatus() {
  const message = notice();
  if (!message || busy) return;
  try {
    const response = await fetch(instagramBase + '/status');
    if (!response.ok) throw new Error();
    const data = await response.json();
    canConnectOAuth = data.canConnectOAuth !== false;
    showStatus(data.instagram);
    const url = new URL(window.location.href);
    const result = url.searchParams.get('instagram_connection');
    if (result) {
      message.textContent = Object.hasOwn(connectionMessages, result)
        ? connectionMessages[result]
        : connectionMessages.failed;
      url.searchParams.delete('instagram_connection');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } else if (!canConnectOAuth && data.instagram.status !== 'connected') {
      message.textContent =
        'A conexão inicial do Instagram com a Meta deve ser feita pelo titular no painel principal (pazo.dev).';
    } else if (!data.instagram.configured) message.textContent = connectionMessages.unavailable;
    else if (data.instagram.status === 'error')
      message.textContent = 'Reconecte a conta para voltar a receber e enviar mensagens.';
  } catch {
    message.textContent = 'Não foi possível consultar o Instagram.';
    const start = connect();
    if (start) start.disabled = true;
  }
}

connect()?.addEventListener('click', async () => {
  const start = connect(),
    message = notice();
  if (!start || !message || busy) return;
  busy = true;
  start.disabled = true;
  message.textContent = '';
  try {
    const response = await fetch(instagramBase + '/connect/start');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || connectionMessages.failed);
    window.location.assign(data.url);
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : connectionMessages.failed;
    start.disabled = false;
    busy = false;
  }
});

disconnect()?.addEventListener('click', async () => {
  const stop = disconnect(),
    message = notice();
  if (!stop || !message || busy) return;
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Desconectar o Instagram?',
      message: 'O atendimento deste perfil pelo Pazo será interrompido.',
      action: 'Desconectar Instagram',
      danger: true,
      opener: stop,
    },
    async () => {
      busy = true;
      stop.disabled = true;
      try {
        const response = await fetch(instagramBase + '/disconnect', { method: 'POST' });
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.error || 'Não foi possível desconectar o Instagram.');
        busy = false;
        showStatus(data.instagram);
        message.textContent = 'Instagram desconectado.';
        await loadOnboarding();
      } catch (error) {
        message.textContent =
          error instanceof Error ? error.message : 'Não foi possível desconectar o Instagram.';
      } finally {
        busy = false;
        stop.disabled = false;
      }
    },
  );
});

const recovery = document.querySelector<HTMLFormElement>('#settingsInstagramRecover');
recovery?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = recovery.querySelector('button');
  const result = document.getElementById('settingsInstagramRecoverResult');
  if (!button || !result || button.disabled) return;
  button.disabled = true;
  result.textContent = 'Buscando a mensagem…';
  try {
    const response = await fetch(instagramBase + '/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: new FormData(recovery).get('username') }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    result.textContent = 'Mensagem disponível em Conversas, no canal Instagram.';
  } catch (error) {
    result.textContent =
      error instanceof Error && error.message
        ? error.message
        : 'Não foi possível recuperar a mensagem.';
  } finally {
    button.disabled = false;
  }
});
