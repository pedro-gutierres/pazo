export const CHAT_HEADER_CLASS = 'h-14 bg-white dark:bg-[#171717] border-b border-neutral-200 dark:border-neutral-800/80 px-4 flex items-center justify-between shrink-0 shadow-sm transition-colors';
export const CHAT_AVATAR_CLASS = 'w-9 h-9 rounded-full bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 flex items-center justify-center font-bold text-xs uppercase';
export const CHAT_LOG_CLASS = 'flex-1 overflow-y-auto custom-scroll p-4 md:p-6 space-y-3 bg-[var(--pazo-bg)] transition-all';

export function chatComposerHtml({
  bar, form, input, attach, file, send, status, accept, attachmentLabel, hideAttachment = false,
  extraControls = '', footer = '', maxLength,
}: Record<'bar' | 'form' | 'input' | 'attach' | 'file' | 'send' | 'status' | 'accept' | 'attachmentLabel', string> & {
  hideAttachment?: boolean; extraControls?: string; footer?: string; maxLength?: number;
}) {
  return `
    <div id="${bar}" class="bg-white dark:bg-[#171717] border-t border-neutral-200 dark:border-neutral-800/80 p-3 shrink-0 flex flex-col gap-1 transition-colors">
      <form id="${form}" class="flex items-center gap-2">
        <input type="text" id="${input}" disabled ${maxLength ? `maxlength="${maxLength}"` : ''} aria-label="Mensagem" placeholder="Escreva sua mensagem"
          class="flex-1 min-w-0 px-4 py-2.5 text-xs rounded-xl bg-neutral-100 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700/60 text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-[var(--pazo-accent)] disabled:opacity-50 transition">
        <button type="button" id="${attach}" ${hideAttachment ? 'hidden ' : ''}disabled class="pazo-secondary" aria-label="${attachmentLabel}"><i class="fa-solid fa-paperclip" aria-hidden="true"></i></button>
        <input type="file" id="${file}" hidden accept="${accept}">
        ${extraControls}
        <button type="submit" id="${send}" disabled
          class="px-4 py-2.5 rounded-xl pazo-filled disabled:opacity-40 font-semibold text-xs flex items-center gap-1.5 transition shadow-sm">
          <span>Enviar</span><i class="fa-solid fa-paper-plane text-[10px]" aria-hidden="true"></i>
        </button>
      </form>
      <p id="${status}" class="pazo-field-hint" role="status" hidden></p>
      ${footer}
    </div>`;
}
