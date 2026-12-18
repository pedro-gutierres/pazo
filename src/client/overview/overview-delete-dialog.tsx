import { useLayoutEffect, useRef } from 'preact/hooks';
import { normalizeSearchText } from '../../shared/dashboard-navigation';
import { Button } from '../components';
import type { OverviewActions, OverviewDeletion } from './overview-shared';

/** O nome digitado confere com o do negócio (sem diferença de maiúsculas e espaços). */
export function deletionNameMatches(deletion: OverviewDeletion) {
  const clean = (text: string) => normalizeSearchText(text.trim().replace(/\s+/g, ' '));
  return clean(deletion.typed) === clean(deletion.name);
}

/** Janela de excluir de vez um negócio arquivado. Abre quando `deletion` deixa de ser nulo. */
export function DeleteBusinessDialog({
  deletion,
  actions,
}: {
  deletion: OverviewDeletion | null;
  actions: Pick<OverviewActions, 'onDeleteInput' | 'onDeleteConfirm' | 'onDeleteClose'>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const open = deletion !== null;
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);
  const matches = deletion ? deletionNameMatches(deletion) : false;
  return (
    <dialog
      ref={dialog}
      id="overviewDeleteDialog"
      class="pz-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-5"
      aria-labelledby="overviewDeleteTitle"
      onClose={() => {
        if (open) actions.onDeleteClose?.();
      }}
    >
      <form
        class="flex max-w-md flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (matches && !deletion?.saving) actions.onDeleteConfirm?.();
        }}
      >
        <h2 id="overviewDeleteTitle" class="m-0 text-base font-semibold text-pz-ink">
          Excluir {deletion?.name} de vez?
        </h2>
        <div
          id="overviewDeleteWarning"
          class="flex flex-col gap-2 rounded-lg border border-pz-danger bg-pz-danger-soft px-4 py-3 text-sm text-pz-ink"
        >
          <p class="m-0 font-semibold text-pz-danger">Isso não tem volta.</p>
          <p class="m-0">
            Todos os dados deste negócio serão apagados para sempre: conversas, contatos, agenda,
            pedidos, orçamentos, cobranças, ofertas, equipe e o jeito de atender da IA.
          </p>
        </div>
        <label class="flex flex-col gap-1.5 text-sm text-pz-ink">
          <span>
            Para confirmar, digite <strong>{deletion?.name}</strong>
          </span>
          <input
            name="business-name"
            autocomplete="off"
            value={deletion?.typed ?? ''}
            onInput={(event) => actions.onDeleteInput?.(event.currentTarget.value)}
            class="h-11 w-full rounded-lg border border-pz-control bg-pz-panel px-3 text-[15px] text-pz-ink focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft"
          />
        </label>
        <p
          id="overviewDeleteStatus"
          role="status"
          class="m-0 text-[13px] text-pz-danger empty:hidden"
        >
          {deletion?.error}
        </p>
        <div class="flex flex-wrap justify-end gap-2">
          <Button id="overviewDeleteCancel" onClick={() => actions.onDeleteClose?.()}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            type="submit"
            disabled={!matches || deletion?.saving}
            data-confirm-delete
          >
            {deletion?.saving ? 'Excluindo…' : 'Excluir de vez'}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
