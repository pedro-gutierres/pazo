import type { MessagePageItem } from '../chat-page';
import {
  createChatAudioPlayers,
  renderChatMessageBody,
  renderChatBubble,
} from '../chat-message-view';
import { dashboardState } from '../state';
import { activeChatChannel } from './context';
import { chatApi } from '../chat-api';
import { renderHtml, html, type TrustedHtml } from '../html';

export let olderMessages: MessagePageItem[] = [];
export const messageHistory = {
  currentMessages: [] as MessagePageItem[],
  olderCursor: null as number | null,
};

export function resetMessageHistory() {
  olderMessages = [];
  messageHistory.currentMessages = [];
  messageHistory.olderCursor = null;
}

export function combineMessages(...pages: MessagePageItem[][]) {
  const messages = new Map<number, MessagePageItem>();
  for (const page of pages) for (const message of page) messages.set(message.id, message);
  return [...messages.values()].sort(
    (a, b) =>
      (parseIsoDate(a.created_at)?.getTime() ?? 0) - (parseIsoDate(b.created_at)?.getTime() ?? 0) ||
      a.id - b.id,
  );
}

export const { bindAudioPlayers, toggleAudioPlayback, toggleAudioTranscript } =
  createChatAudioPlayers(() => document.getElementById('messagesArea'));

function mediaUrl(id: number, attachment?: number, download = false) {
  const query = new URLSearchParams({ msg_id: String(id) });
  const workspace = window.__PAZO_CONTEXT__?.workspaceSlug;
  if (workspace) query.set('w', workspace);
  if (attachment !== undefined) query.set('attachment', String(attachment));
  if (download) query.set('download', '1');
  return '/api/media?' + query.toString();
}

export function openImageLightbox(msgId, attachment?: number) {
  const modal = document.querySelector<HTMLDialogElement>('#imageLightboxModal');
  const img = document.getElementById('lightboxImg');
  const dl = document.getElementById('lightboxDownloadBtn');
  if (!modal || !img || !dl) return;
  delete modal.dataset.simulation;
  img.src = mediaUrl(msgId, attachment);
  dl.href = mediaUrl(msgId, attachment, true);
  if (!modal.open) modal.showModal();
}

export function closeImageLightbox() {
  const modal = document.querySelector<HTMLDialogElement>('#imageLightboxModal');
  const img = document.getElementById('lightboxImg');
  if (modal) {
    modal.close();
    delete modal.dataset.simulation;
  }
  if (img) img.src = '';
}

export async function loadOlderMessages(button: HTMLButtonElement) {
  const id = dashboardState.activeConversationId;
  const before = messageHistory.olderCursor;
  if (!id || !before || activeChatChannel() !== 'whatsapp' || button.disabled) return;
  const revision = dashboardState.channelRevision;
  button.disabled = true;
  try {
    const response = await chatApi.messages(id, 'whatsapp', before);
    const data = await response.json();
    if (!response.ok) throw new Error();
    if (id !== dashboardState.activeConversationId || revision !== dashboardState.channelRevision)
      return;
    olderMessages = combineMessages(data.messages ?? [], olderMessages);
    messageHistory.olderCursor = data.before ?? null;
    renderMessages(combineMessages(olderMessages, messageHistory.currentMessages), true);
    document.querySelector('[data-chat-action="older"]')?.focus();
  } catch {
    showToast('Não foi possível carregar as mensagens anteriores.', 'rose');
  } finally {
    button.disabled = false;
  }
}

export function renderMessages(msgs, keepScroll = false) {
  const area = document.getElementById('messagesArea');
  if (msgs.length === 0) {
    renderHtml(
      area,
      html`<div class="h-full flex items-center justify-center text-pazo-muted text-xs">
        Nenhuma mensagem nesta conversa ainda.
      </div>`,
    );
    return;
  }

  const previousHeight = area.scrollHeight;
  const previousTop = area.scrollTop;
  let lastDateKey = null;
  const htmlParts: TrustedHtml[] =
    messageHistory.olderCursor && activeChatChannel() === 'whatsapp'
      ? [
          html`<button type="button" class="pazo-secondary self-center" data-chat-action="older">
            Carregar mensagens anteriores
          </button>`,
        ]
      : [];

  msgs.forEach((m) => {
    const d = parseIsoDate(m.created_at);
    const dateKey = d ? getBrasiliaDateKey(d) : 'sem_data';

    if (d && dateKey !== lastDateKey) {
      lastDateKey = dateKey;
      const dividerLabel = getWhatsAppDateDividerLabel(d);
      htmlParts.push(html`<div class="flex justify-center my-3.5 sticky top-1 z-10 select-none">
        <span
          class="px-3.5 py-1 rounded-lg text-[10px] font-semibold uppercase tracking-wider bg-pazo-panel text-pazo-muted border border-pazo-line"
        >
          ${dividerLabel}
        </span>
      </div>`);
    }

    const isPatient = m.direction === 'in';
    const isHumanAgent = m.status === 'human';
    const timeStr = formatMessageTime(m.created_at);
    const extras = (m.attachments || []).map((file) => {
      const position = Number(file.position);
      const url = mediaUrl(m.id, position);
      return file.media_type === 'image'
        ? html`<img
              loading="lazy"
              src="${url}"
              alt="Foto da conversa"
              data-chat-action="image"
              data-msg-id="${m.id}"
              data-attachment="${position}"
              class="max-w-full max-h-64 rounded-xl cursor-zoom-in"
            /><span class="hidden">Foto indisponível</span>`
        : html`<audio
            controls
            preload="metadata"
            src="${url}"
            class="max-w-full"
            aria-label="Áudio da conversa"
          ></audio>`;
    });
    const bodyHtml = html`${renderChatMessageBody(m, mediaUrl)}${extras}`;

    htmlParts.push(
      renderChatBubble({
        isPatient,
        isHumanAgent,
        bodyHtml,
        timeStr,
        delivery:
          m.wa_origin === 'business_app'
            ? 'Enviada pelo celular'
            : m.wa_origin === 'history'
              ? 'Histórico importado'
              : m.channel === 'instagram'
                ? 'Envio confirmado pela Meta'
                : 'Entregue e sincronizado',
      }),
    );
  });

  renderHtml(area, html`${htmlParts}`);
  bindAudioPlayers();
  area.scrollTop = keepScroll
    ? area.scrollHeight - previousHeight + previousTop
    : area.scrollHeight;
}
