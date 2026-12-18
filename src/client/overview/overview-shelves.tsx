import type { ArchivedWorkspace } from '../../account/workspace-contract';
import type { OverviewOtherAccount } from '../../app/workspace/overview-contract';
import { Button, cx } from '../components';
import { ChevronIcon } from '../components/icons';

const list =
  'm-0 flex list-none flex-col divide-y divide-pz-line rounded-xl border border-pz-line bg-pz-panel p-0';
const item = 'flex flex-wrap items-center justify-between gap-3 px-5 py-3';

/** Equipes de outras contas: cada uma abre no próprio endereço, com o próprio login. */
export function OtherAccounts({ accounts }: { accounts: OverviewOtherAccount[] }) {
  if (!accounts.length) return null;
  return (
    <section id="otherAccounts" aria-labelledby="otherAccountsTitle" class="flex flex-col gap-2">
      <h2 id="otherAccountsTitle" class="m-0 text-sm font-semibold text-pz-ink">
        Você também trabalha em
      </h2>
      <ul class={list}>
        {accounts.map((account) => (
          <li key={account.url} class={item}>
            <div class="flex min-w-0 flex-col">
              <span class="text-sm font-medium text-pz-ink">{account.name}</span>
              {account.workspaces.join(', ') !== account.name && (
                <span class="text-[13px] text-pz-muted">
                  {account.workspaces.join(', ') || 'Nenhum negócio liberado ainda'}
                </span>
              )}
            </div>
            <a
              href={account.url}
              class="text-sm font-medium text-pz-ink underline underline-offset-4"
            >
              Abrir<span class="sr-only"> {account.name}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Negócios guardados: nada foi apagado, e cada um pode voltar. */
export function ArchivedBusinesses({
  items,
  open,
  restoring,
  onRestore,
  onDelete,
}: {
  items: ArchivedWorkspace[];
  /** Sem nenhum negócio ativo, os arquivados já aparecem abertos. */
  open: boolean;
  restoring?: string | null;
  onRestore?: (slug: string) => void;
  onDelete?: (slug: string) => void;
}) {
  if (!items.length) return null;
  return (
    <details id="archivedBusinesses" open={open} class="group">
      <summary class="flex w-fit cursor-pointer list-none items-center gap-2 rounded px-5 text-sm text-pz-muted hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent [&::-webkit-details-marker]:hidden">
        Arquivados ({items.length})
        <span
          aria-hidden="true"
          class="transition-transform group-open:rotate-180 motion-reduce:transition-none [&_svg]:h-3 [&_svg]:w-3"
        >
          <ChevronIcon />
        </span>
      </summary>
      <ul class={cx(list, 'mt-3')}>
        {items.map((business) => (
          <li key={business.slug} class={item}>
            <span class="min-w-0 text-sm text-pz-ink">{business.name}</span>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                data-restore-business={business.slug}
                disabled={Boolean(restoring)}
                onClick={() => onRestore?.(business.slug)}
              >
                {restoring === business.slug ? 'Trazendo…' : 'Trazer de volta'}
                <span class="sr-only"> {business.name}</span>
              </Button>
              {onDelete && (
                <Button
                  variant="danger"
                  data-delete-business={business.slug}
                  disabled={Boolean(restoring)}
                  onClick={() => onDelete(business.slug)}
                >
                  Excluir
                  <span class="sr-only"> {business.name}</span>
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
