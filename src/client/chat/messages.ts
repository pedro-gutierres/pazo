import { h } from 'preact';
import type { MessagePageItem } from '../chat-page';
import { dashboardState } from '../state';
import { channelRevision } from '../core/state';
import { activeChatChannel } from './context';
import { chatApi } from '../chat-api';
import { mountScreen } from '../components';
import {
  type LogItem,
  type LogMessage,
  MessageLog,
  type MessageContent,
  type MessageLogState,
} from './message-log';

type ChatMessage = MessagePageItem & {
  direction?: string;
  status?: string;
  body?: string;
  media_type?: string;
  media_key?: string | boolean | null;
  channel?: string;
  caption?: string;
  wa_origin?: string;
  attachments?: { position: number | string; media_type: string }[];
};

export let olderMessages: MessagePageItem[] = [];
export const messageHistory = {
  currentMessages: [] as MessagePageItem[],
  olderCursor: null as number | null,
};

const area = () => document.getElementById('messagesArea');
const log: MessageLogState = {
  status: 'idle',
  channel: 'whatsapp',
  items: [],
  older: false,
  loadingOlder: false,
};

function draw() {
  const root = area();
  if (!root) return;
  log.channel = activeChatChannel();
  mountScreen(root, h(MessageLog, { state: { ...log }, actions }));
}

/** Pausa os áudios da conversa (ao trocar de conversa ou de canal). */
function pauseAudio() {
  for (const audio of Array.from(area()?.querySelectorAll('audio') ?? [])) audio.pause();
}

export function resetMessageHistory() {
  olderMessages = [];
  messageHistory.currentMessages = [];
  messageHistory.olderCursor = null;
}

/** Mostra o estado vazio (sem conversa aberta) ou "Abrindo conversa…". */
export function showMessagePlaceholder(status: 'idle' | 'opening') {
  pauseAudio();
  Object.assign(log, { status, items: [], older: false, loadingOlder: false });
  draw();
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

function mediaUrl(id: number, attachment?: number, download = false) {
  const query = new URLSearchParams({ msg_id: String(id) });
  const workspace = window.__PAZO_CONTEXT__?.workspaceSlug;
  if (workspace) query.set('w', workspace);
  if (attachment !== undefined) query.set('attachment', String(attachment));
  if (download) query.set('download', '1');
  return '/api/media?' + query.toString();
}

export function openImageLightbox(msgId: number, attachment?: number) {
  const modal = document.querySelector<HTMLDialogElement>('#imageLightboxModal');
  const img = document.getElementById('lightboxImg') as HTMLImageElement | null;
  const dl = document.getElementById('lightboxDownloadBtn') as HTMLAnchorElement | null;
  if (!modal || !img || !dl) return;
  delete modal.dataset.simulation;
  img.src = mediaUrl(msgId, attachment);
  dl.href = mediaUrl(msgId, attachment, true);
  if (!modal.open) modal.showModal();
}

export function closeImageLightbox() {
  const modal = document.querySelector<HTMLDialogElement>('#imageLightboxModal');
  const img = document.getElementById('lightboxImg') as HTMLImageElement | null;
  if (modal) {
    modal.close();
    delete modal.dataset.simulation;
  }
  if (img) img.src = '';
}

async function loadOlderMessages() {
  const id = dashboardState.activeConversationId;
  const before = messageHistory.olderCursor;
  if (!id || !before || activeChatChannel() !== 'whatsapp' || log.loadingOlder) return;
  const revision = channelRevision.value;
  log.loadingOlder = true;
  draw();
  try {
    const response = await chatApi.messages(id, 'whatsapp', before);
    const data = await response.json();
    if (!response.ok) throw new Error();
    if (id !== dashboardState.activeConversationId || revision !== channelRevision.value) return;
    olderMessages = combineMessages(data.messages ?? [], olderMessages);
    messageHistory.olderCursor = data.before ?? null;
    log.loadingOlder = false;
    renderMessages(combineMessages(olderMessages, messageHistory.currentMessages), true);
    document.querySelector<HTMLElement>('[data-chat-action="older"]')?.focus();
  } catch {
    showToast('Não foi possível carregar as mensagens anteriores.', 'rose');
  } finally {
    log.loadingOlder = false;
    draw();
  }
}

const actions = {
  onOlder: () => void loadOlderMessages(),
  onImage: openImageLightbox,
  onPlayError: () =>
    showToast(
      'Não foi possível reproduzir este formato diretamente; use o ícone de download.',
      'amber',
    ),
};

// Textos que o Pazo grava para a IA quando a mídia chega sem legenda; a mídia já fala por si.
const mediaPlaceholders = new Set([
  '[Imagem recebida]',
  '[Imagem enviada]',
  '[Áudio enviado]',
  '[Mensagem de áudio recebida]',
]);

function content(m: ChatMessage): MessageContent {
  const body = String(m.body || '');
  if (m.media_type === 'audio') {
    const transcribed = /^\[Áudio transcrito\]:\s*/i;
    const transcript = transcribed.test(body) ? body.replace(transcribed, '').trim() : '';
    const instagramText =
      !transcript && m.channel === 'instagram' && body && !mediaPlaceholders.has(body.trim())
        ? body
        : '';
    return {
      type: 'audio',
      src: m.media_key ? mediaUrl(m.id) : undefined,
      download: m.media_key ? mediaUrl(m.id, undefined, true) : undefined,
      transcript: transcript || undefined,
      caption: [instagramText, m.caption].filter(Boolean).join('\n') || undefined,
      unavailable: m.media_key ? 'Áudio expirado (retenção de 30 dias)' : 'Áudio indisponível',
    };
  }
  if (m.media_type === 'image') {
    const caption = body.trim();
    return {
      type: 'image',
      src: m.media_key ? mediaUrl(m.id) : undefined,
      download: m.media_key ? mediaUrl(m.id, undefined, true) : undefined,
      caption: caption && !mediaPlaceholders.has(caption) ? caption : undefined,
      unavailable: m.media_key ? 'Foto expirada (retenção de 30 dias)' : 'Imagem indisponível',
    };
  }
  if (m.media_key && (m.media_type === 'document' || m.media_type === 'video'))
    return {
      type: 'file',
      text: body,
      label: m.media_type === 'video' ? 'Baixar vídeo' : 'Baixar arquivo',
      href: mediaUrl(m.id, undefined, true),
    };
  return { type: 'text', text: body };
}

function delivery(m: ChatMessage) {
  if (m.direction === 'in') return undefined;
  if (m.wa_origin === 'business_app') return 'Enviada pelo celular';
  if (m.wa_origin === 'history') return 'Histórico importado';
  return m.channel === 'instagram' ? 'Envio confirmado pela Meta' : 'Entregue e sincronizado';
}

export function renderMessages(msgs: ChatMessage[], keepScroll = false) {
  const root = area();
  if (!root) return;
  if (!msgs.length) {
    Object.assign(log, { status: 'empty', items: [], older: false });
    draw();
    return;
  }
  const previousHeight = root.scrollHeight;
  const previousTop = root.scrollTop;
  const items: LogItem[] = [];
  let lastDay: string | null = null;
  for (const m of msgs) {
    const date = parseIsoDate(m.created_at);
    const day = date ? getBrasiliaDateKey(date) : 'sem_data';
    if (date && day !== lastDay) {
      lastDay = day;
      items.push({ kind: 'day', key: 'day-' + day, label: getWhatsAppDateDividerLabel(date) });
    }
    const message: LogMessage = {
      id: m.id,
      author: m.direction === 'in' ? 'customer' : m.status === 'human' ? 'human' : 'ai',
      time: formatMessageTime(m.created_at),
      delivery: delivery(m),
      content: content(m),
      extras: (m.attachments ?? []).map((file) => ({
        type: file.media_type === 'image' ? 'image' : 'audio',
        src: mediaUrl(m.id, Number(file.position)),
        attachment: Number(file.position),
      })),
    };
    items.push({ kind: 'message', message });
  }
  Object.assign(log, {
    status: 'ready',
    items,
    older: Boolean(messageHistory.olderCursor && activeChatChannel() === 'whatsapp'),
  });
  draw();
  root.scrollTop = keepScroll
    ? root.scrollHeight - previousHeight + previousTop
    : root.scrollHeight;
}

draw();
