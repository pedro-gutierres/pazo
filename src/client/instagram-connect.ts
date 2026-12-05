import { loadOnboarding } from './onboarding-page';
import { runConfirmedAction } from './confirmation-ui';
import { apiFetch } from './core/fetch';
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

type InstagramLogin = 'instagram' | 'facebook';
type InstagramLinkedPage = 'shared' | 'not_shared' | 'not_requested' | 'unknown';

const connectButtons = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('[data-instagram-login]'));
const choice = () => document.getElementById('settingsInstagramChoice');
const disconnect = () =>
  document.getElementById('settingsInstagramDisconnect') as HTMLButtonElement | null;
const notice = () => document.getElementById('settingsInstagramNotice');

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
let busy = false;
let canConnectOAuth = true;

function showStatus(account: InstagramStatus) {
  const label = document.getElementById('settingsInstagramStatus');
  const options = choice(),
    stop = disconnect();
  if (!label || !options || !stop) return;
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
  options.hidden = account.status === 'connected';
  const logins = account.logins ?? [];
  for (const button of connectButtons()) {
    const login = button.dataset.instagramLogin as InstagramLogin;
    const option = button.parentElement;
    if (option) option.hidden = !logins.includes(login);
    button.disabled = busy || !canConnectOAuth || !account.configured;
  }
  stop.hidden = account.status !== 'connected';
  stop.disabled = busy;
}

export async function loadInstagramStatus() {
  const message = notice();
  if (!message || busy) return;
  try {
    const response = await apiFetch(instagramBase + '/status');
    if (!response.ok) throw new Error();
    const data = await response.json();
    canConnectOAuth = data.canConnectOAuth !== false;
    showStatus(data.instagram);
    const url = new URL(window.location.href);
    const result = url.searchParams.get('instagram_connection');
    if (result) {
      message.textContent =
        (Object.hasOwn(connectionMessages, result) ? connectionMessages[result] : undefined) ??
        failedMessage;
      const warning = linkedPageWarnings[data.instagram.linked_page as InstagramLinkedPage];
      if (result === 'connected' && warning) message.textContent += ' ' + warning;
      url.searchParams.delete('instagram_connection');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } else if (!canConnectOAuth && data.instagram.status !== 'connected') {
      message.textContent =
        'A conexão inicial do Instagram com a Meta deve ser feita pelo titular no painel principal (pazo.dev).';
    } else if (!data.instagram.configured) message.textContent = unavailableMessage;
    else if (data.instagram.status === 'error')
      message.textContent = 'Reconecte a conta para voltar a receber e enviar mensagens.';
    else if (data.instagram.status === 'connected')
      message.textContent =
        linkedPageWarnings[data.instagram.linked_page as InstagramLinkedPage] ?? '';
  } catch {
    message.textContent = 'Não foi possível consultar o Instagram.';
    for (const button of connectButtons()) button.disabled = true;
  }
}

async function startConnection(start: HTMLButtonElement) {
  const message = notice();
  const login = start.dataset.instagramLogin;
  if (!message || busy || !login) return;
  busy = true;
  for (const button of connectButtons()) button.disabled = true;
  message.textContent = '';
  try {
    const response = await apiFetch(
      instagramBase + '/connect/start?login=' + encodeURIComponent(login),
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || failedMessage);
    window.location.assign(data.url);
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : failedMessage;
    for (const button of connectButtons()) button.disabled = false;
    busy = false;
  }
}

for (const button of connectButtons())
  button.addEventListener('click', () => void startConnection(button));

disconnect()?.addEventListener('click', async () => {
  const stop = disconnect(),
    message = notice();
  if (!stop || !message || busy) return;
  await runConfirmedAction(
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
        const response = await apiFetch(instagramBase + '/disconnect', { method: 'POST' });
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
