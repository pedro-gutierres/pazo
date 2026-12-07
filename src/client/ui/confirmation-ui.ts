import { h, render } from 'preact';

export interface ConfirmationOptions {
  title: string;
  message?: string;
  action: string;
  cancel?: string;
  danger?: boolean;
  opener?: HTMLElement | null;
}

function ConfirmationContent({
  options,
  modal,
  cancelRef,
}: {
  options: ConfirmationOptions;
  modal: HTMLDialogElement;
  cancelRef: (button: HTMLButtonElement | null) => void;
}) {
  return [
    h('h2', { id: 'pazoConfirmTitle' }, options.title),
    h(
      'p',
      { id: 'pazoConfirmMessage', class: 'pz-description', hidden: !options.message },
      options.message,
    ),
    h('div', { class: 'pz-confirm-actions' }, [
      h(
        'button',
        {
          type: 'button',
          class: 'pz-secondary',
          'data-confirm-cancel': '',
          ref: cancelRef,
          onClick: () => modal.close('cancel'),
        },
        options.cancel || 'Cancelar',
      ),
      h(
        'button',
        {
          type: 'button',
          class: `pz-primary${options.danger ? ' pz-danger-action' : ''}`,
          'data-confirm-accept': '',
          onClick: () => modal.close('confirm'),
        },
        options.action,
      ),
    ]),
  ];
}

let dialog: HTMLDialogElement | undefined;
let confirming = false;
const pending = new Set<string>();

export function confirmAction(options: ConfirmationOptions): Promise<boolean> {
  if (confirming) return Promise.resolve(false);
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'pazoConfirmDialog';
    dialog.className = 'pz-card pz-confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'pazoConfirmTitle');
    const modal = dialog;
    modal.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (modal.open) modal.close('cancel');
    });
    document.body.append(modal);
  }
  const modal = dialog;
  const opener = options.opener ?? document.activeElement;
  const buttons: { cancel?: HTMLButtonElement } = {};
  render(
    h(ConfirmationContent, {
      options,
      modal,
      cancelRef: (button) => {
        buttons.cancel = button ?? undefined;
      },
    }),
    modal,
  );
  if (options.message) modal.setAttribute('aria-describedby', 'pazoConfirmMessage');
  else modal.removeAttribute('aria-describedby');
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
    buttons.cancel?.focus();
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
