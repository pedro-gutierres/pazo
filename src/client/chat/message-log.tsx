import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { SupportedChannel } from '../../channels/core/channels';
import {
  Button,
  ChatAudio,
  ChatBubble,
  type ChatAuthor,
  ChatFile,
  ChatImage,
  ChatText,
  emptyCaptionTrack,
  InstagramIcon,
  WhatsAppIcon,
} from '../components';

export type MessageContent =
  | { type: 'text'; text: string }
  | {
      type: 'audio';
      src?: string;
      download?: string;
      transcript?: string;
      caption?: string;
      unavailable: string;
    }
  | { type: 'image'; src?: string; download?: string; caption?: string; unavailable: string }
  | { type: 'file'; text: string; label: string; href: string };

export type MessageExtra = { type: 'image' | 'audio'; src: string; attachment: number };

export type LogMessage = {
  id: number;
  author: ChatAuthor;
  time: string;
  delivery?: string;
  content: MessageContent;
  extras: MessageExtra[];
};

export type LogItem =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'message'; message: LogMessage };

export type MessageLogState = {
  /** idle: nenhuma conversa aberta; opening: carregando a conversa escolhida. */
  status: 'idle' | 'opening' | 'empty' | 'ready';
  channel: SupportedChannel;
  items: LogItem[];
  older: boolean;
  loadingOlder: boolean;
  focusOlderToken?: number;
};

export type MessageLogActions = {
  onOlder: () => void;
  onImage: (id: number, attachment?: number) => void;
  onPlayError: () => void;
};

function Content({ message, actions }: { message: LogMessage; actions: MessageLogActions }) {
  const { content, id } = message;
  const key = String(id);
  if (content.type === 'audio')
    return (
      <ChatAudio
        id={key}
        src={content.src}
        download={content.download}
        transcript={content.transcript}
        caption={content.caption}
        unavailable={content.unavailable}
        onPlayError={actions.onPlayError}
      />
    );
  if (content.type === 'image')
    return content.src ? (
      <ChatImage
        id={key}
        src={content.src}
        download={content.download}
        caption={content.caption}
        alt="Foto enviada pelo contato"
        unavailable={content.unavailable}
        onOpen={() => actions.onImage(id)}
      />
    ) : (
      <span class="text-[13px] italic text-pz-muted">{content.unavailable}</span>
    );
  if (content.type === 'file')
    return (
      <>
        {content.text && <ChatText text={content.text} />}
        <ChatFile name={content.label} href={content.href} />
      </>
    );
  return <ChatText text={content.text} />;
}

function Message({ message, actions }: { message: LogMessage; actions: MessageLogActions }) {
  return (
    <ChatBubble author={message.author} time={message.time} delivery={message.delivery}>
      <Content message={message} actions={actions} />
      {message.extras.map((extra) =>
        extra.type === 'image' ? (
          <ChatImage
            key={extra.attachment}
            id={String(message.id)}
            src={extra.src}
            compact
            alt="Foto da conversa"
            onOpen={() => actions.onImage(message.id, extra.attachment)}
          />
        ) : (
          <audio
            key={extra.attachment}
            controls
            preload="metadata"
            src={extra.src}
            aria-label="Áudio da conversa"
            class="max-w-full"
          >
            <track kind="captions" srclang="pt-BR" src={emptyCaptionTrack} />
          </audio>
        ),
      )}
    </ChatBubble>
  );
}

function Placeholder({ children }: { children: ComponentChildren }) {
  return (
    <div class="m-auto flex flex-col items-center gap-3 p-6 text-center text-[13px] text-pz-muted">
      {children}
    </div>
  );
}

/** Histórico da conversa aberta, com divisões por dia e as mídias de cada mensagem. */
export function MessageLog({
  state,
  actions,
}: {
  state: MessageLogState;
  actions: MessageLogActions;
}) {
  const olderButton = useRef<HTMLButtonElement>(null);
  const lastFocusToken = useRef(state.focusOlderToken ?? 0);
  useLayoutEffect(() => {
    const token = state.focusOlderToken ?? 0;
    if (token !== lastFocusToken.current) {
      lastFocusToken.current = token;
      olderButton.current?.focus();
    }
  }, [state.focusOlderToken]);

  if (state.status === 'idle') {
    const Icon = state.channel === 'instagram' ? InstagramIcon : WhatsAppIcon;
    return (
      <Placeholder>
        <span
          id="chatEmptyChannelIcon"
          class={
            'flex h-14 w-14 items-center justify-center rounded-2xl ' +
            (state.channel === 'instagram'
              ? 'bg-pz-instagram-soft text-pz-instagram'
              : 'bg-pz-whatsapp-soft text-pz-whatsapp')
          }
        >
          <Icon size={26} />
        </span>
        <p class="m-0 font-medium text-pz-ink">
          Selecione um contato na lista ao lado para ver o histórico.
        </p>
      </Placeholder>
    );
  }
  if (state.status === 'opening') return <Placeholder>Abrindo conversa…</Placeholder>;
  if (state.status === 'empty')
    return <Placeholder>Nenhuma mensagem nesta conversa ainda.</Placeholder>;
  return (
    <>
      {state.older && (
        <Button
          buttonRef={olderButton}
          variant="secondary"
          class="self-center"
          data-chat-action="older"
          disabled={state.loadingOlder}
          onClick={actions.onOlder}
        >
          Carregar mensagens anteriores
        </Button>
      )}
      {state.items.map((item) =>
        item.kind === 'day' ? (
          <div key={item.key} class="sticky top-1 z-10 my-2 flex justify-center">
            <span class="rounded-full border border-pz-line bg-pz-panel px-3 py-1 text-[11px] font-medium text-pz-muted">
              {item.label}
            </span>
          </div>
        ) : (
          <Message key={item.message.id} message={item.message} actions={actions} />
        ),
      )}
    </>
  );
}
