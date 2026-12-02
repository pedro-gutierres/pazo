import { html, type TrustedHtml } from './html';

interface ChatMessageBody {
  id: number | string;
  body?: string;
  media_type?: string;
  media_key?: string | boolean | null;
  channel?: string;
  caption?: string;
}

function formatAudioSeconds(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins + ':' + (secs < 10 ? '0' : '') + secs;
}

export function createChatAudioPlayers(getRoot: () => HTMLElement | null) {
  const find = (id: string) => {
    const element = document.getElementById(id);
    return element && getRoot()?.contains(element) ? element : null;
  };
  let currentlyPlayingAudioId: string | null = null;

  function toggleAudioPlayback(id: number | string) {
    const msgId = String(id);
    const audio = find('audioEl_' + msgId);
    const icon = find('audioIcon_' + msgId);
    if (!audio || !icon) return;

    if (currentlyPlayingAudioId && currentlyPlayingAudioId !== msgId) {
      const prevAudio = find('audioEl_' + currentlyPlayingAudioId);
      const prevIcon = find('audioIcon_' + currentlyPlayingAudioId);
      if (prevAudio) prevAudio.pause();
      if (prevIcon) prevIcon.className = 'fa-solid fa-play text-[11px] ml-0.5';
    }

    if (audio.paused) {
      const playPromise = audio.play();
      currentlyPlayingAudioId = msgId;
      icon.className = 'fa-solid fa-pause text-[11px]';
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          icon.className = 'fa-solid fa-play text-[11px] ml-0.5';
          showToast(
            'Não foi possível reproduzir este formato diretamente; use o ícone de download.',
            'amber',
          );
        });
      }
    } else {
      audio.pause();
      icon.className = 'fa-solid fa-play text-[11px] ml-0.5';
    }
  }

  function toggleAudioTranscript(msgId: number | string) {
    const box = find('transcriptBox_' + msgId);
    const lbl = find('btnTranscriptText_' + msgId);
    if (!box || !lbl) return;
    const willShow = box.classList.contains('hidden');
    if (willShow) {
      box.classList.remove('hidden');
      lbl.innerText = 'Ocultar transcrição';
    } else {
      box.classList.add('hidden');
      lbl.innerText = 'Exibir transcrição';
    }
  }

  function bindAudioPlayers() {
    const audios = getRoot()?.querySelectorAll('audio[data-msg-id]');
    audios?.forEach((audio) => {
      const msgId = audio.getAttribute('data-msg-id');
      const range = find('audioRange_' + msgId);
      const timeLbl = find('audioTime_' + msgId);
      const icon = find('audioIcon_' + msgId);
      const controls = find('audioControls_' + msgId);
      const expiredBadge = find('audioExpired_' + msgId);

      audio.addEventListener('loadedmetadata', () => {
        if (timeLbl && Number.isFinite(audio.duration)) {
          timeLbl.innerText = formatAudioSeconds(audio.duration);
        }
      });

      audio.addEventListener('timeupdate', () => {
        if (range && Number.isFinite(audio.duration) && audio.duration > 0) {
          range.value = String(Math.round((audio.currentTime / audio.duration) * 100));
        }
        if (timeLbl) {
          const totalStr = Number.isFinite(audio.duration)
            ? ' / ' + formatAudioSeconds(audio.duration)
            : '';
          timeLbl.innerText = formatAudioSeconds(audio.currentTime) + totalStr;
        }
      });

      audio.addEventListener('ended', () => {
        if (icon) icon.className = 'fa-solid fa-play text-[11px] ml-0.5';
        if (range) range.value = '0';
        if (timeLbl && Number.isFinite(audio.duration)) {
          timeLbl.innerText = formatAudioSeconds(audio.duration);
        }
        if (currentlyPlayingAudioId === msgId) currentlyPlayingAudioId = null;
      });

      audio.addEventListener('pause', () => {
        if (icon) icon.className = 'fa-solid fa-play text-[11px] ml-0.5';
      });
      audio.addEventListener('error', () => {
        if (controls) controls.classList.add('hidden');
        if (expiredBadge) expiredBadge.classList.remove('hidden');
      });

      if (range) {
        range.addEventListener('input', () => {
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            audio.currentTime = (Number(range.value) / 100) * audio.duration;
          }
        });
      }
    });
  }

  function pause() {
    getRoot()
      ?.querySelectorAll('audio')
      .forEach((audio) => {
        if (!audio.paused) audio.pause();
      });
    currentlyPlayingAudioId = null;
  }
  return { bindAudioPlayers, toggleAudioPlayback, toggleAudioTranscript, pause };
}

export function renderChatMessageBody(
  m: ChatMessageBody,
  mediaUrl: (id: number | string, attachment?: number, download?: boolean) => string,
  unavailable = 'expirado (retenção de 30 dias)',
): TrustedHtml {
  if (m.media_type === 'audio') {
    const rawBody = String(m.body || '');
    const transcript = rawBody.replace(/^\[Áudio transcrito\]:\s*/i, '').trim();
    const hasTranscript =
      rawBody.toLowerCase().startsWith('[áudio transcrito]:') && transcript.length > 0;
    const hasMedia = !!m.media_key;

    const mediaPart = hasMedia
      ? html`<div id="audioControls_${m.id}" class="flex items-center gap-2.5 py-1">
            <button
              type="button"
              data-chat-action="play"
              data-msg-id="${m.id}"
              class="w-9 h-9 rounded-full pazo-filled flex items-center justify-center shrink-0 shadow-sm transition active:scale-95"
              title="Reproduzir áudio"
            >
              <i id="audioIcon_${m.id}" class="fa-solid fa-play text-[11px] ml-0.5"></i>
            </button>
            <div class="flex-1 min-w-0">
              <input
                id="audioRange_${m.id}"
                type="range"
                min="0"
                max="100"
                value="0"
                class="w-full h-1.5 bg-pazo-soft rounded-lg appearance-none cursor-pointer accent-[var(--pazo-accent)]"
              />
              <div class="flex items-center justify-between text-[10px] text-pazo-muted mt-1">
                <span id="audioTime_${m.id}" class="font-mono">0:00</span>
                <span class="flex items-center gap-1.5">
                  <i class="fa-solid fa-microphone text-[var(--pazo-accent)]"></i>
                  <a
                    href="${mediaUrl(m.id, undefined, true)}"
                    download
                    title="Baixar áudio"
                    class="hover:text-[var(--pazo-accent)] transition"
                    ><i class="fa-solid fa-download"></i
                  ></a>
                </span>
              </div>
            </div>
            <audio
              id="audioEl_${m.id}"
              data-msg-id="${m.id}"
              preload="metadata"
              src="${mediaUrl(m.id)}"
            ></audio>
          </div>
          <div id="audioExpired_${m.id}" class="hidden text-[11px] text-pazo-muted italic py-1">
            <i class="fa-regular fa-clock mr-1"></i>Áudio ${unavailable}
          </div>`
      : html`<div class="text-[11px] text-pazo-muted italic py-1">
          <i class="fa-solid fa-microphone-slash mr-1"></i>Áudio indisponível
        </div>`;

    const transcriptPart = hasTranscript
      ? html`<button
            type="button"
            data-chat-action="transcript"
            data-msg-id="${m.id}"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-pazo-soft hover:bg-pazo-accent-soft border border-pazo-line text-[11px] font-semibold text-pazo-text transition"
          >
            <i class="fa-regular fa-file-lines text-[10px] text-[var(--pazo-accent)]"></i>
            <span id="btnTranscriptText_${m.id}">Exibir transcrição</span>
          </button>
          <div
            id="transcriptBox_${m.id}"
            class="hidden p-2.5 rounded-xl bg-pazo-soft border border-pazo-line text-[11px] text-pazo-text leading-relaxed whitespace-pre-wrap break-words"
          >
            ${transcript}
          </div>`
      : m.channel === 'instagram' && rawBody && !rawBody.startsWith('[Mensagem de áudio recebida]')
        ? html`<div class="whitespace-pre-wrap break-words">${rawBody}</div>`
        : '';

    return html`<div class="w-60 sm:w-72 max-w-full space-y-2">
      ${mediaPart}${transcriptPart}${
        m.caption ? html`<div class="whitespace-pre-wrap break-words">${m.caption}</div>` : ''
      }
    </div>`;
  }

  if (m.media_type === 'image') {
    const caption = String(m.body || '').trim();
    const showCaption = caption && caption !== '[Imagem enviada pelo paciente]';
    const imagePart = m.media_key
      ? html`<div class="relative group">
            <img
              src="${mediaUrl(m.id)}"
              alt="Foto enviada pelo paciente"
              data-chat-action="image"
              data-msg-id="${m.id}"
              class="w-full max-h-64 object-cover rounded-xl cursor-zoom-in border border-pazo-line bg-pazo-soft"
            />
            <div
              class="hidden px-3 py-2 rounded-lg bg-pazo-soft border border-pazo-line text-[11px] text-pazo-muted italic"
            >
              <i class="fa-regular fa-clock mr-1"></i>Foto
              ${
                unavailable.startsWith('expirado')
                  ? 'expirada (retenção de 30 dias)'
                  : 'indisponível'
              }
            </div>
          </div>
          <div class="flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              data-chat-action="image"
              data-msg-id="${m.id}"
              class="inline-flex items-center gap-1 text-pazo-muted hover:text-[var(--pazo-accent)] font-semibold transition"
            >
              <i class="fa-solid fa-magnifying-glass-plus text-[10px]"></i><span>Ampliar</span>
            </button>
            <a
              href="${mediaUrl(m.id, undefined, true)}"
              download
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-pazo-soft hover:bg-pazo-accent-soft border border-pazo-line text-pazo-text font-semibold transition"
            >
              <i class="fa-solid fa-download text-[10px] text-[var(--pazo-accent)]"></i
              ><span>Baixar foto</span>
            </a>
          </div>`
      : html`<div class="text-[11px] text-pazo-muted italic">[Imagem indisponível]</div>`;

    return html`<div class="space-y-2 max-w-[260px] sm:max-w-[300px]">
      ${imagePart}${
        showCaption ? html`<div class="whitespace-pre-wrap break-words">${caption}</div>` : ''
      }
    </div>`;
  }

  if (m.media_key && (m.media_type === 'document' || m.media_type === 'video')) {
    const label = m.media_type === 'video' ? 'Baixar vídeo' : 'Baixar arquivo';
    return html`<div class="space-y-1">
      <div class="whitespace-pre-wrap break-words">${m.body ?? ''}</div>
      <a href="${mediaUrl(m.id, undefined, true)}" download class="underline">${label}</a>
    </div>`;
  }
  return html`<div class="whitespace-pre-wrap break-words">${m.body ?? ''}</div>`;
}

export function renderChatBubble({
  isPatient,
  isHumanAgent = false,
  bodyHtml,
  timeStr,
  delivery,
}: {
  isPatient: boolean;
  isHumanAgent?: boolean;
  bodyHtml: TrustedHtml;
  timeStr: string;
  delivery?: string;
}): TrustedHtml {
  if (isPatient) {
    return html`<div class="flex flex-col items-start max-w-[85%] md:max-w-[70%]">
      <div
        class="bg-pazo-panel text-pazo-text p-3 rounded-2xl rounded-tl-sm border border-pazo-line text-xs leading-relaxed"
      >
        ${bodyHtml}
        <div class="text-[10px] text-pazo-muted text-right mt-1 font-mono tabular-nums">
          ${timeStr}
        </div>
      </div>
    </div>`;
  }
  return html`<div class="flex flex-col items-end max-w-[85%] md:max-w-[70%] ml-auto">
    <div
      class="${
        isHumanAgent
          ? 'bg-pazo-soft border-pazo-line text-pazo-text'
          : 'bg-pazo-accent-soft border-pazo-accent-line text-pazo-text'
      } p-3 rounded-2xl rounded-tr-sm border text-xs leading-relaxed"
    >
      <div
        class="text-[10px] font-semibold mb-1 ${
          isHumanAgent ? 'text-pazo-muted' : 'text-pazo-accent'
        }"
      >
        ${isHumanAgent ? 'Você' : 'Atendente IA'}
      </div>
      ${bodyHtml}
      <div
        class="text-[10px] text-pazo-muted text-right mt-1 font-mono tabular-nums flex items-center justify-end gap-1"
      >
        <span>${timeStr}</span>
        ${
          delivery
            ? html`<i
              class="fa-solid fa-check-double text-[9px] text-pazo-accent"
              title="${delivery}"
              aria-hidden="true"
            ></i>`
            : ''
        }
      </div>
    </div>
  </div>`;
}
