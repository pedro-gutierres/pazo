import { duplicateWorkspaceNames, normalizeSearchText } from '../../shared/dashboard-navigation';
import { controlClass, cx } from '../components';
import { BusinessRow, NewBusinessRow } from './overview-business-items';
import { ArchivedBusinesses, OtherAccounts } from './overview-shelves';
import { DeleteBusinessDialog } from './overview-delete-dialog';
import { QuotaDialog } from './overview-quota-modal';
import {
  type Overview,
  type OverviewActions,
  type OverviewQuota,
  type OverviewState,
  type OverviewWorkspace,
  initialOverviewState,
} from './overview-shared';

export { initialOverviewState };
export type { Overview, OverviewActions, OverviewQuota, OverviewState, OverviewWorkspace };

const primary =
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

const secondary =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-sm font-medium text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

/** A partir daqui, a busca aparece e "Novo negócio" sobe para o começo da lista. */
const SEARCH_FROM = 8;

/** Meus negócios: uma lista só, com um negócio por linha e "Novo negócio" junto. */
export function OverviewScreen({
  state,
  actions,
}: {
  state: OverviewState;
  actions: OverviewActions;
}) {
  const { overview } = state;
  const rows = overview?.workspaces ?? [];
  const totalCount = overview?.total ?? rows.length;
  const filteredTotal = overview?.filtered_total ?? rows.length;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / (overview?.page_size ?? 50)));
  const page = overview?.page ?? state.page;
  const empty = Boolean(overview) && totalCount === 0;
  const long = totalCount >= SEARCH_FROM;
  const duplicates = duplicateWorkspaceNames(rows);
  const archived = overview?.archived ?? [];
  const otherAccounts = overview?.other_accounts ?? [];
  const create = state.canCreate && !state.query.trim() && (
    <NewBusinessRow onCreate={actions.onCreate} />
  );

  return (
    <div class="mx-auto flex w-full max-w-xl flex-col gap-5">
      <p
        id="overviewStatus"
        role="status"
        class={cx('m-0 text-[13px]', state.error ? 'text-pz-danger' : 'text-pz-muted')}
        hidden={!state.status}
      >
        {state.status}
      </p>

      {empty && (
        <section
          id="overviewEmptyState"
          aria-labelledby="overviewEmptyTitle"
          class="mx-auto mt-[6vh] flex w-full max-w-xl flex-col items-start gap-4 rounded-xl border border-pz-line bg-pz-panel p-6 sm:p-8"
        >
          <h2 id="overviewEmptyTitle" class="m-0 text-2xl font-semibold text-pz-ink">
            {!state.canCreate
              ? 'Nenhum negócio por aqui ainda'
              : archived.length
                ? 'Nenhum negócio ativo agora'
                : 'Crie seu primeiro negócio'}
          </h2>
          {state.canCreate ? (
            <button
              id="btnCreateFirstWorkspace"
              type="button"
              class={primary}
              onClick={actions.onCreate}
            >
              {archived.length ? 'Criar negócio' : 'Começar'}
            </button>
          ) : (
            <p class="m-0 text-[15px] text-pz-muted">
              Peça a quem cuida da equipe para liberar um negócio para você.
            </p>
          )}
        </section>
      )}

      {long && (
        <input
          id="overviewSearch"
          type="search"
          aria-label="Buscar negócio"
          value={state.query}
          placeholder="Buscar negócio"
          onInput={(event) => actions.onSearch?.(event.currentTarget.value)}
          class={cx(controlClass, 'h-11')}
        />
      )}

      {totalCount > 0 && rows.length === 0 && (
        <section id="overviewNoResults" class="flex flex-col items-start gap-3 px-5">
          <p role="status" class="m-0 text-sm text-pz-muted">
            Nenhum negócio com esse nome.
          </p>
          <button
            id="btnClearOverviewSearch"
            type="button"
            class={secondary}
            onClick={actions.onClearSearch}
          >
            Limpar busca
          </button>
        </section>
      )}

      {rows.length > 0 && (
        <ul
          id="businessCards"
          aria-label="Meus negócios"
          class="m-0 flex list-none flex-col divide-y divide-pz-line rounded-xl border border-pz-line bg-pz-panel p-0"
        >
          {long && create}
          {rows.map((row) => (
            <BusinessRow
              key={row.slug}
              row={row}
              userSlug={state.userSlug}
              actions={actions}
              isHomonym={duplicates.has(normalizeSearchText(row.name))}
              // Com um negócio só, o limite do plano já é o dele; um já definido segue editável.
              showLimit={totalCount > 1 || row.quota.limit !== null}
            />
          ))}
          {!long && create}
        </ul>
      )}

      {totalPages > 1 && actions.onPage && (
        <nav
          id="overviewPagination"
          aria-label="Páginas de negócios"
          class="flex items-center justify-between gap-3 text-sm"
        >
          <span class="text-pz-muted">
            Página {page} de {totalPages}
          </span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class={secondary}
              disabled={page <= 1}
              onClick={() => actions.onPage?.(page - 1)}
            >
              Anterior
            </button>
            <button
              type="button"
              class={secondary}
              disabled={page >= totalPages}
              onClick={() => actions.onPage?.(page + 1)}
            >
              Próxima
            </button>
          </div>
        </nav>
      )}

      <OtherAccounts accounts={otherAccounts} />
      <ArchivedBusinesses
        items={archived}
        open={empty}
        restoring={state.restoring}
        onRestore={actions.onRestore}
        onDelete={actions.onDelete}
      />

      <QuotaDialog quota={state.quota} actions={actions} />
      <DeleteBusinessDialog deletion={state.deleting ?? null} actions={actions} />
    </div>
  );
}
