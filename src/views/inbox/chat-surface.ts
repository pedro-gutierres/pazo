export const CHAT_HEADER_CLASS =
  'h-14 bg-pazo-panel border-b border-pazo-line px-4 flex items-center justify-between shrink-0 transition-colors';
export const CHAT_AVATAR_CLASS =
  'w-9 h-9 rounded-full bg-pazo-accent-soft border border-pazo-accent-line text-pazo-accent flex items-center justify-center font-semibold text-xs uppercase';
export const CHAT_LOG_CLASS =
  'flex-1 overflow-y-auto custom-scroll p-4 md:p-6 space-y-3 bg-pazo-bg transition-colors';

export function chatComposerHtml({
  bar,
  form,
  input,
  attach,
  file,
  send,
  status,
  accept,
  attachmentLabel,
  hideAttachment = false,
  extraControls = '',
  footer = '',
  maxLength,
}: Record<
  'bar' | 'form' | 'input' | 'attach' | 'file' | 'send' | 'status' | 'accept' | 'attachmentLabel',
  string
> & {
  hideAttachment?: boolean;
  extraControls?: string;
  footer?: string;
  maxLength?: number;
}) {
  return `
    <div id="${bar}" class="bg-pazo-panel border-t border-pazo-line p-3 shrink-0 flex flex-col gap-1.5 transition-colors">
      <form id="${form}" class="flex items-center gap-2">
        <input type="text" id="${input}" disabled ${maxLength ? `maxlength="${maxLength}"` : ''} aria-label="Mensagem" placeholder="Escreva sua mensagem"
          class="flex-1 min-w-0 px-3.5 py-2 text-xs rounded-xl bg-pazo-soft border border-pazo-control-line text-pazo-text placeholder:text-pazo-muted focus:outline-none disabled:opacity-50 transition">
        <button type="button" id="${attach}" ${hideAttachment ? 'hidden ' : ''}disabled class="pazo-secondary" aria-label="${attachmentLabel}"><i class="fa-solid fa-paperclip" aria-hidden="true"></i></button>
        <input type="file" id="${file}" hidden accept="${accept}">
        ${extraControls}
        <button type="submit" id="${send}" disabled
          class="px-4 py-2.5 rounded-xl pazo-filled disabled:opacity-40 font-semibold text-xs flex items-center gap-1.5 transition">
          <span>Enviar</span><i class="fa-solid fa-paper-plane text-[10px]" aria-hidden="true"></i>
        </button>
      </form>
      <p id="${status}" class="pazo-field-hint" role="status" hidden></p>
      ${footer}
    </div>`;
}
