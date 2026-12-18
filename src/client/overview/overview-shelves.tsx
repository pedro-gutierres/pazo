import type { ArchivedWorkspace } from '../../account/workspace-contract';
import type { OverviewOtherAccount } from '../../app/workspace/overview-contract';
import { Button } from '../components';

const list =
  'm-0 flex list-none flex-col divide-y divide-pz-line rounded-xl border border-pz-line bg-pz-panel p-0';
const item = 'flex flex-wrap items-center justify-between gap-3 px-4 py-3';

/** Equipes de outras contas: cada uma abre no próprio endereço, com o próprio login. */
export function OtherAccounts({ accounts }: { accounts: OverviewOtherAccount[] }) {
  if (!accounts.length) return null;
  return (
    <section id="otherAccounts" aria-labelledby="otherAccountsTitle" class="flex flex-col gap-2">
      <h3 id="otherAccountsTitle" class="m-0 text-sm font-semibold text-pz-ink">
        Você também trabalha em
      </h3>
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
  restoring,
  onRestore,
  onDelete,
}: {
  items: ArchivedWorkspace[];
  restoring?: string | null;
  onRestore?: (slug: string) => void;
  onDelete?: (slug: string) => void;
}) {
  if (!items.length) return null;
  return (
    <section
      id="archivedBusinesses"
      aria-labelledby="archivedBusinessesTitle"
      class="flex flex-col gap-2"
    >
      <h3 id="archivedBusinessesTitle" class="m-0 text-sm font-semibold text-pz-ink">
        Arquivados
      </h3>
      <ul class={list}>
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
    </section>
  );
}
