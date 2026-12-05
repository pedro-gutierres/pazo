import { dashboardContext } from '../core/context';
import {
  formatMessageTime,
  getBrasiliaDateKey,
  getWhatsAppDateDividerLabel,
  parseIsoDate,
} from '../core/clock';
import type { LogItem, LogMessage, MessageContent } from './message-log';

export interface MessagePageItem {
  id: number;
  created_at: string;
}

export type ChatMessage = MessagePageItem & {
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

const lightboxElements = () => ({
  modal: document.getElementById('imageLightboxModal') as HTMLDialogElement | null,
  img: document.getElementById('lightboxImg') as HTMLImageElement | null,
  dl: document.getElementById('lightboxDownloadBtn') as HTMLAnchorElement | null,
});

export function combineMessages(...pages: ChatMessage[][]): ChatMessage[] {
  const messages = new Map<number, ChatMessage>();
  for (const page of pages) for (const message of page) messages.set(message.id, message);
  return [...messages.values()].sort(
    (a, b) =>
      (parseIsoDate(a.created_at)?.getTime() ?? 0) - (parseIsoDate(b.created_at)?.getTime() ?? 0) ||
      a.id - b.id,
  );
}

export function mediaUrl(id: number, attachment?: number, download = false) {
  const query = new URLSearchParams({ msg_id: String(id) });
  const workspace = dashboardContext?.workspaceSlug;
  if (workspace) query.set('w', workspace);
  if (attachment !== undefined) query.set('attachment', String(attachment));
  if (download) query.set('download', '1');
  return '/api/media?' + query.toString();
}

export function openImageLightbox(msgId: number, attachment?: number) {
  const { modal, img, dl } = lightboxElements();
  if (!modal || !img || !dl) return;
  delete modal.dataset.simulation;
  img.src = mediaUrl(msgId, attachment);
  dl.href = mediaUrl(msgId, attachment, true);
  if (!modal.open) modal.showModal();
}

export function closeImageLightbox() {
  const { modal, img } = lightboxElements();
  if (modal) {
    modal.close();
    delete modal.dataset.simulation;
  }
  if (img) img.src = '';
}

export function bindImageLightbox() {
  const { modal } = lightboxElements();
  if (!modal) return;
  modal.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeImageLightbox();
  });
  modal.addEventListener('click', (event) => {
    if (
      event.target === modal ||
      (event.target instanceof Element && event.target.closest('[data-close-image-lightbox]'))
    ) {
      closeImageLightbox();
    }
  });
}

// Textos que o Pazo grava para a IA quando a mídia chega sem legenda; a mídia já fala por si.
const mediaPlaceholders = new Set([
  '[Imagem recebida]',
  '[Imagem enviada]',
  '[Áudio enviado]',
  '[Mensagem de áudio recebida]',
]);

function contentOf(m: ChatMessage): MessageContent {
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

function deliveryOf(m: ChatMessage) {
  if (m.direction === 'in') return undefined;
  if (m.wa_origin === 'business_app') return 'Enviada pelo celular';
  if (m.wa_origin === 'history') return 'Histórico importado';
  return m.channel === 'instagram' ? 'Envio confirmado pela Meta' : 'Entregue e sincronizado';
}

export function buildMessageLogItems(msgs: ChatMessage[]): LogItem[] {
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
      delivery: deliveryOf(m),
      content: contentOf(m),
      extras: (m.attachments ?? []).map((file) => ({
        type: file.media_type === 'image' ? 'image' : 'audio',
        src: mediaUrl(m.id, Number(file.position)),
        attachment: Number(file.position),
      })),
    };
    items.push({ kind: 'message', message });
  }
  return items;
}
