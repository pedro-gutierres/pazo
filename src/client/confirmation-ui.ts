import { html, renderHtml } from './html';

export interface ConfirmationOptions {
  title: string;
  message?: string;
  action: string;
  danger?: boolean;
  opener?: HTMLElement | null;
}

let dialog: HTMLDialogElement | undefined;
let confirming = false;
const pending = new Set<string>();

export function confirmAction(options: ConfirmationOptions): Promise<boolean> {
  if (confirming) return Promise.resolve(false);
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'pazoConfirmDialog';
    dialog.className = 'pazo-card pazo-confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'pazoConfirmTitle');
    renderHtml(
      dialog,
      html`
      <h2 id="pazoConfirmTitle"></h2>
      <p id="pazoConfirmMessage" class="pazo-description" hidden></p>
      <div class="pazo-confirm-actions">
        <button type="button" class="pazo-secondary" data-confirm-cancel>Cancelar</button>
        <button type="button" class="pazo-primary" data-confirm-accept></button>
      </div>`,
    );
    const modal = dialog;
    modal
      .querySelector('[data-confirm-cancel]')
      ?.addEventListener('click', () => modal.close('cancel'));
    modal
      .querySelector('[data-confirm-accept]')
      ?.addEventListener('click', () => modal.close('confirm'));
    modal.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (modal.open) modal.close('cancel');
    });
    document.body.append(modal);
  }
  const modal = dialog;
  const opener = options.opener ?? document.activeElement;
  const title = modal.querySelector('#pazoConfirmTitle')!;
  const message = document.getElementById('pazoConfirmMessage')!;
  const accept = modal.querySelector('[data-confirm-accept]')!;
  title.textContent = options.title;
  message.textContent = options.message ?? '';
  message.hidden = !options.message;
  if (message.hidden) modal.removeAttribute('aria-describedby');
  else modal.setAttribute('aria-describedby', message.id);
  accept.textContent = options.action;
  accept.classList.toggle('pazo-danger-action', options.danger === true);
  modal.returnValue = '';

  if (typeof modal.showModal !== 'function') return Promise.resolve(false);
  confirming = true;
  return new Promise((resolve) => {
    const finish = () => {
      confirming = false;
      resolve(modal.returnValue === 'confirm');
      // Let callers release a disabled opener before restoring focus.
      queueMicrotask(() => {
        if (
          !confirming &&
          (document.activeElement?.tagName === 'BODY' || modal.contains(document.activeElement)) &&
          opener instanceof HTMLElement &&
          opener.isConnected
        )
          opener.focus({ preventScroll: true });
      });
    };
    modal.addEventListener('close', finish, { once: true });
    try {
      modal.showModal();
    } catch {
      modal.removeEventListener('close', finish);
      finish();
      return;
    }
    (modal.querySelector('[data-confirm-cancel]') as unknown as HTMLButtonElement).focus();
  });
}

export async function runConfirmedAction(
  options: ConfirmationOptions,
  perform: () => Promise<void>,
) {
  const key = options.title;
  if (pending.has(key)) return;
  pending.add(key);
  try {
    if (await confirmAction(options)) await perform();
  } finally {
    pending.delete(key);
  }
}
