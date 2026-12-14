import { useLayoutEffect, useRef } from 'preact/hooks';
import { PaperclipIcon, SendIcon } from '../components/icons';

export interface ChatComposerProps {
  hasActive: boolean;
  instagram: boolean;
  composerAvailable: boolean;
  sending: boolean;
  draft: string;
  attachmentName: string | null;
  onDraft: (text: string) => void;
  onAttachment: (file: File | null) => void;
  onSend: () => void;
}

/** Barra de envio manual da conversa com suporte a anexos no Instagram. */
export function ChatComposer({
  hasActive,
  instagram,
  composerAvailable,
  sending,
  draft,
  attachmentName,
  onDraft,
  onAttachment,
  onSend,
}: ChatComposerProps) {
  const attachRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (!attachmentName && attachRef.current && attachRef.current.value) {
      attachRef.current.value = '';
    }
  }, [attachmentName]);

  return (
    <div
      id="inputBar"
      class="flex shrink-0 flex-col gap-1.5 border-t border-pz-line bg-pz-panel px-3 py-3 sm:px-4"
    >
      <form
        id="chatSendForm"
        class="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSend();
        }}
      >
        <input
          type="text"
          id="messageInput"
          disabled={!composerAvailable || sending || Boolean(attachmentName)}
          aria-label="Mensagem"
          placeholder={
            hasActive && !composerAvailable
              ? 'Conta do Instagram desconectada'
              : 'Escreva sua mensagem'
          }
          value={draft}
          onInput={(event) => onDraft(event.currentTarget.value)}
          class="h-11 min-w-0 flex-1 rounded-full border border-pz-control bg-pz-panel px-4 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft disabled:opacity-60"
        />
        <button
          type="button"
          id="chatAttachButton"
          hidden={!instagram}
          disabled={!composerAvailable || sending}
          aria-label={attachmentName ? 'Remover anexo' : 'Anexar foto ou áudio'}
          onClick={() => {
            if (attachmentName) onAttachment(null);
            else attachRef.current?.click();
          }}
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-pz-muted hover:bg-pz-soft hover:text-pz-ink disabled:opacity-40"
        >
          <PaperclipIcon size={18} class="h-[18px] w-[18px]" />
        </button>
        <input
          ref={attachRef}
          type="file"
          id="chatAttachInput"
          hidden
          accept=".jpg,.jpeg,.png,.aac,.m4a,.wav,image/jpeg,image/png,audio/aac,audio/mp4,audio/wav"
          onChange={(event) => onAttachment(event.currentTarget.files?.[0] ?? null)}
        />
        <button
          type="submit"
          id="sendBtn"
          aria-label="Enviar"
          disabled={!composerAvailable || sending}
          class="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover disabled:opacity-40"
        >
          <span class="hidden sm:inline">Enviar</span>
          <SendIcon size={16} class="h-4 w-4" />
        </button>
      </form>
      <p
        id="chatAttachmentStatus"
        class="m-0 px-1 text-[13px] text-pz-muted"
        role="status"
        hidden={!attachmentName}
      >
        {attachmentName ? `${attachmentName} · Clique no clipe para remover.` : ''}
      </p>
      <p class="m-0 px-1 text-[12px] text-pz-muted">
        Ao enviar uma mensagem manual, a IA pausa neste contato até você reativar.
      </p>
    </div>
  );
}
