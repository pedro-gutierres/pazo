import { useLayoutEffect, useRef } from 'preact/hooks';
import { Button } from '../components';
import type { OverviewActions, OverviewQuota } from './overview-shared';

/** Janela do limite mensal de respostas de um negócio. Abre quando `quota` deixa de ser nulo. */
export function QuotaDialog({
  quota,
  actions,
}: {
  quota: OverviewQuota | null;
  actions: Pick<OverviewActions, 'onQuotaInput' | 'onQuotaSave' | 'onQuotaClose'>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const open = quota !== null;
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      id="overviewQuotaDialog"
      class="pz-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-5"
      aria-labelledby="overviewQuotaTitle"
      onClose={() => {
        if (open) actions.onQuotaClose();
      }}
    >
      <form
        id="overviewQuotaForm"
        class="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!quota?.saving) actions.onQuotaSave();
        }}
      >
        <div class="flex flex-col gap-1">
          <h2 id="overviewQuotaTitle" class="m-0 text-base font-semibold text-pz-ink">
            Limite de respostas deste negócio
          </h2>
          <p id="overviewQuotaWorkspace" class="m-0 text-[13px] text-pz-muted">
            {quota?.name}
          </p>
        </div>
        <label class="flex flex-col gap-1.5 text-sm font-medium text-pz-ink">
          Teto mensal de respostas
          <input
            name="limit"
            type="number"
            min="0"
            step="1"
            placeholder="Sem limite próprio"
            value={quota?.limit ?? ''}
            onInput={(event) => actions.onQuotaInput(event.currentTarget.value)}
            class="h-11 w-full max-w-[13rem] rounded-lg border border-pz-control bg-pz-panel px-3 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft"
          />
        </label>
        <p class="m-0 text-[13px] text-pz-muted">
          Deixe em branco para este negócio usar livremente as respostas do seu plano. Use zero para
          pausar novas respostas da IA neste negócio.
        </p>
        <p
          id="overviewQuotaStatus"
          role="status"
          class="m-0 text-[13px] text-pz-danger empty:hidden"
        >
          {quota?.error}
        </p>
        <div class="flex flex-wrap justify-end gap-2">
          <Button id="overviewQuotaCancel" onClick={actions.onQuotaClose}>
            Cancelar
          </Button>
          <Button variant="primary" type="submit" disabled={quota?.saving}>
            Salvar limite
          </Button>
        </div>
      </form>
    </dialog>
  );
}
