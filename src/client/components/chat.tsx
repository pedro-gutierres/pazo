import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { cx } from './cx';
import { Diamond } from './diamond';
import {
  CheckDoubleIcon,
  DownloadIcon,
  FileIcon,
  MicIcon,
  PauseIcon,
  PlayIcon,
  ZoomIcon,
} from './icons';

export type ChatAuthor = 'customer' | 'ai' | 'human';

/** Balão de mensagem: cliente à esquerda; IA e equipe à direita. */
export function ChatBubble({
  author,
  time,
  delivery,
  children,
}: {
  author: ChatAuthor;
  time: string;
  /** Situação do envio, mostrada como um ✓✓ discreto nas mensagens enviadas. */
  delivery?: string;
  children: ComponentChildren;
}) {
  const customer = author === 'customer';
  return (
    <div
      class={cx(
        'flex max-w-[85%] flex-col md:max-w-[70%]',
        customer ? 'items-start' : 'ml-auto items-end',
      )}
    >
      <div
        class={cx(
          'flex flex-col gap-1 rounded-2xl border px-3.5 py-2.5 text-sm leading-relaxed text-pz-ink',
          customer && 'rounded-tl-md border-pz-line bg-pz-panel',
          author === 'ai' && 'rounded-tr-md border-transparent bg-pz-accent-soft',
          author === 'human' && 'rounded-tr-md border-pz-line bg-pz-soft',
        )}
      >
        {!customer && (
          <span
            class={cx(
              'flex items-center gap-1.5 text-[11px] font-semibold',
              author === 'ai' ? 'text-pz-accent' : 'text-pz-muted',
            )}
          >
            {author === 'ai' && <Diamond size={6} />}
            {author === 'ai' ? 'IA' : 'Você'}
          </span>
        )}
        {children}
        <span class="flex items-center gap-1 self-end text-[11px] tabular-nums text-pz-muted">
          {time}
          {delivery && (
            <span role="img" aria-label={delivery} title={delivery} class="text-pz-accent">
              <CheckDoubleIcon size={13} />
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

export function ChatText({ text }: { text: string }) {
  return <div class="whitespace-pre-wrap break-words">{text}</div>;
}

function clock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export const emptyCaptionTrack = 'data:text/vtt;charset=utf-8,WEBVTT';

function captionTrack(transcript?: string) {
  const text = transcript?.trim();
  return text
    ? `data:text/vtt;charset=utf-8,${encodeURIComponent(`WEBVTT\n\n00:00.000 --> 99:59:59.000\n${text}`)}`
    : emptyCaptionTrack;
}

/** Áudio com reprodução, progresso, download e transcrição opcional. */
export function ChatAudio({
  id,
  src,
  download,
  transcript,
  caption,
  unavailable = 'Áudio indisponível',
  onPlayError,
}: {
  id: string;
  src?: string;
  /** Formato que o navegador não toca; sem ele, o áudio aparece como indisponível. */
  onPlayError?: () => void;
  /** Endereço para baixar; sem ele, usa o próprio `src`. */
  download?: string;
  transcript?: string;
  caption?: string;
  unavailable?: string;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);

  useLayoutEffect(() => {
    const element = audio.current;
    if (!element) return;
    const sync = () => {
      setPlaying(!element.paused);
      setPosition(element.currentTime);
      if (Number.isFinite(element.duration)) setDuration(element.duration);
    };
    const fail = () => setFailed(true);
    for (const name of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata'])
      element.addEventListener(name, sync);
    element.addEventListener('error', fail);
    return () => {
      element.pause?.();
      for (const name of ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata'])
        element.removeEventListener(name, sync);
      element.removeEventListener('error', fail);
    };
  }, []);

  const toggle = () => {
    const element = audio.current;
    if (!element) return;
    if (!element.paused) return element.pause();
    // Um áudio por vez na conversa.
    for (const other of Array.from(
      element.closest('[role="log"]')?.querySelectorAll('audio') ?? [],
    ))
      if (other !== element) other.pause();
    void element.play()?.catch?.(() => (onPlayError ? onPlayError() : setFailed(true)));
  };

  const progress = duration > 0 ? Math.round((position / duration) * 100) : 0;
  return (
    <div class="flex w-60 max-w-full flex-col gap-2 sm:w-72">
      {src && !failed ? (
        <div class="flex items-center gap-2.5 py-0.5">
          <button
            type="button"
            data-chat-action="play"
            data-msg-id={id}
            aria-label={playing ? 'Pausar áudio' : 'Reproduzir áudio'}
            onClick={toggle}
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-pz-primary text-pz-on-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
          >
            {playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
          </button>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <input
              type="range"
              min={0}
              max={100}
              value={progress}
              aria-label="Posição do áudio"
              onInput={(event) => {
                const element = audio.current;
                if (element && duration > 0)
                  element.currentTime = (Number(event.currentTarget.value) / 100) * duration;
              }}
              class="h-1.5 w-full cursor-pointer accent-[var(--pz-primary)]"
            />
            <span class="flex items-center justify-between text-[11px] text-pz-muted">
              <span class="tabular-nums">
                {playing || position ? `${clock(position)} / ${clock(duration)}` : clock(duration)}
              </span>
              <a
                href={download ?? src}
                download
                aria-label="Baixar áudio"
                class="text-pz-muted hover:text-pz-ink"
              >
                <DownloadIcon size={14} />
              </a>
            </span>
          </div>
          <audio ref={audio} data-msg-id={id} preload="metadata" src={src}>
            <track
              kind="captions"
              srclang="pt-BR"
              label="Transcrição"
              src={captionTrack(transcript)}
            />
          </audio>
        </div>
      ) : (
        <span class="flex items-center gap-1.5 text-[13px] italic text-pz-muted">
          <MicIcon size={14} />
          {unavailable}
        </span>
      )}
      {transcript && (
        <>
          <button
            type="button"
            data-chat-action="transcript"
            aria-expanded={showTranscript}
            onClick={() => setShowTranscript(!showTranscript)}
            class="self-start text-[13px] font-medium text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current"
          >
            {showTranscript ? 'Ocultar transcrição' : 'Exibir transcrição'}
          </button>
          <div
            hidden={!showTranscript}
            class="whitespace-pre-wrap break-words rounded-lg bg-pz-panel/70 px-3 py-2 text-[13px] leading-relaxed"
          >
            {transcript}
          </div>
        </>
      )}
      {caption && <ChatText text={caption} />}
    </div>
  );
}

export function ChatImage({
  id,
  src,
  download,
  caption,
  alt = 'Imagem enviada na conversa',
  unavailable = 'Foto indisponível',
  compact = false,
  onOpen,
}: {
  id: string;
  src: string;
  /** Endereço para baixar; sem ele, usa o próprio `src`. */
  download?: string;
  caption?: string;
  alt?: string;
  unavailable?: string;
  /** Só a imagem, sem os botões de ampliar e baixar (anexos extras). */
  compact?: boolean;
  onOpen: () => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div class="flex max-w-[260px] flex-col gap-2 sm:max-w-[300px]">
      {failed ? (
        <span class="rounded-lg border border-pz-line bg-pz-soft px-3 py-2 text-[13px] italic text-pz-muted">
          {unavailable}
        </span>
      ) : (
        <>
          <button
            type="button"
            data-chat-action="image"
            data-msg-id={id}
            onClick={onOpen}
            class="block cursor-zoom-in"
          >
            <img
              src={src}
              alt={alt}
              loading="lazy"
              onError={() => setFailed(true)}
              class="max-h-64 w-full rounded-xl border border-pz-line bg-pz-soft object-cover"
            />
          </button>
          {!compact && (
            <span class="flex items-center justify-between gap-2 text-[13px]">
              <button
                type="button"
                onClick={onOpen}
                class="flex items-center gap-1 font-medium text-pz-muted hover:text-pz-ink"
              >
                <ZoomIcon size={14} />
                Ampliar
              </button>
              <a
                href={download ?? src}
                download
                class="flex items-center gap-1 font-medium text-pz-muted hover:text-pz-ink"
              >
                <DownloadIcon size={14} />
                Baixar foto
              </a>
            </span>
          )}
        </>
      )}
      {caption && <ChatText text={caption} />}
    </div>
  );
}

export function ChatFile({ name, href }: { name: string; href: string }) {
  return (
    <a
      href={href}
      download={name}
      class="flex items-center gap-2 rounded-lg border border-pz-line bg-pz-panel px-3 py-2 text-[13px] font-medium text-pz-ink hover:bg-pz-soft"
    >
      <FileIcon size={16} />
      <span class="break-all">{name}</span>
    </a>
  );
}
