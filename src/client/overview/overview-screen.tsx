import { duplicateWorkspaceNames, normalizeSearchText } from '../../shared/dashboard-navigation';
import { cx } from '../components';
import { PazoIcon } from '../components/pazo-icon';
import {
  brokenChannel,
  BusinessCard,
  BusinessCompactRow,
  hasAnyConfiguredChannel,
} from './overview-business-items';
import { ArchivedBusinesses, OtherAccounts } from './overview-shelves';
import { QuotaDialog } from './overview-quota-modal';
import {
  type Overview,
  type OverviewActions,
  type OverviewQuota,
  type OverviewState,
  type OverviewStatusFilter,
  type OverviewWorkspace,
  formatDate,
  initialOverviewState,
  UsageMeter,
} from './overview-shared';

export { initialOverviewState };
export type {
  Overview,
  OverviewActions,
  OverviewQuota,
  OverviewState,
  OverviewStatusFilter,
  OverviewWorkspace,
};

const primary =
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

const secondary =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-sm font-medium text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

const STATUS_FILTERS: ReadonlyArray<{ id: OverviewStatusFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'attention', label: 'Precisam de atenção' },
  { id: 'setup', label: 'Em preparação' },
  { id: 'live', label: 'Atendendo' },
  { id: 'paused', label: 'Pausados' },
];

function localFilterRows(
  rows: OverviewWorkspace[],
  query: string,
  statusFilter: OverviewStatusFilter,
): OverviewWorkspace[] {
  const normalized = normalizeSearchText(query);
  return rows
    .filter((row) => {
      if (statusFilter === 'all') return true;
      const broken = Boolean(brokenChannel(row));
      const hasChannel = hasAnyConfiguredChannel(row);
      if (statusFilter === 'attention') {
        return (
          (row.urgent_count ?? 0) > 0 ||
          broken ||
          row.pending_attendance > 0 ||
          row.pending_claims > 0 ||
          row.quota.state !== 'ok'
        );
      }
      if (statusFilter === 'live') return row.ai_active;
      if (statusFilter === 'paused') return !row.ai_active && hasChannel && !broken;
      if (statusFilter === 'setup') return !row.ai_active && !hasChannel;
      return true;
    })
    .filter((row) => {
      if (!normalized) return true;
      return [row.name, row.public_name ?? '', row.slug]
        .map(normalizeSearchText)
        .some((text) => text.includes(normalized));
    });
}

/** Meus negócios: até 3 em cartões, a partir de 4 em lista compacta com busca e filtros. */
export function OverviewScreen({
  state,
  actions,
}: {
  state: OverviewState;
  actions: OverviewActions;
}) {
  const { overview } = state;
  const serverPaged = overview?.total !== undefined;
  const rawRows = overview?.workspaces ?? [];
  const rows = serverPaged ? rawRows : localFilterRows(rawRows, state.query, state.statusFilter);
  const totalCount = overview?.total ?? rawRows.length;
  const filteredTotal = overview?.filtered_total ?? rows.length;
  const page = overview?.page ?? state.page ?? 1;
  const pageSize = overview?.page_size ?? 50;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const empty = Boolean(overview) && totalCount === 0;
  const compactMode = totalCount >= 4;
  const hasFilters = Boolean(state.query.trim()) || state.statusFilter !== 'all';
  const pool = overview?.pool;
  const duplicates = duplicateWorkspaceNames(rows);
  // Com um negócio só, o limite do plano já é o dele; um limite já definido segue editável.
  const showLimit = (row: OverviewWorkspace) => totalCount > 1 || row.quota.limit !== null;
  const archived = overview?.archived ?? [];
  const otherAccounts = overview?.other_accounts ?? [];
  const limitReached =
    state.canCreate &&
    overview?.can_create_workspace === false &&
    overview?.workspace_limit !== null &&
    overview?.workspace_limit !== undefined;

  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 id="businessesHeading" class="m-0 text-xl font-semibold text-pz-ink">
          Meus negócios
        </h2>
        {state.canCreate && totalCount > 0 && !limitReached && (
          <button type="button" id="btnNewBusiness" class={primary} onClick={actions.onCreate}>
            <PazoIcon name="plus" class="h-4 w-4" />
            Novo negócio
          </button>
        )}
      </div>

      {limitReached && (
        <section
          id="overviewLimitNotice"
          role="status"
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pz-line bg-pz-soft px-4 py-3 text-sm"
        >
          <p class="m-0 text-pz-ink">
            {overview?.workspace_limit === 1
              ? 'Seu plano inclui 1 negócio.'
              : `Seu plano inclui ${overview?.workspace_limit} negócios.`}{' '}
            Para criar outro, mude de plano.
          </p>
          {overview?.can_manage_billing && actions.onOpenPlan && (
            <button type="button" class={secondary} onClick={actions.onOpenPlan}>
              Ver plano
            </button>
          )}
        </section>
      )}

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
          <h3 id="overviewEmptyTitle" class="m-0 text-2xl font-semibold text-pz-ink">
            {!state.canCreate
              ? 'Nenhum negócio por aqui ainda'
              : archived.length
                ? 'Nenhum negócio ativo agora'
                : 'Crie seu primeiro negócio'}
          </h3>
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

      {pool && totalCount > 0 && (
        <section
          id="overviewPoolPanel"
          aria-labelledby="overviewPoolHeading"
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pz-line bg-pz-panel px-4 py-3 text-sm"
        >
          <h3 id="overviewPoolHeading" class="m-0 text-sm font-semibold text-pz-ink">
            Respostas da IA neste mês
          </h3>
          <div id="overviewPool" class="flex min-w-[14rem] flex-col gap-1">
            <UsageMeter used={pool.used} limit={pool.limit} />
            {pool.reset_at && (
              <span class="text-[12px] text-pz-muted">
                Renova em {formatDate.format(new Date(pool.reset_at))}
              </span>
            )}
          </div>
        </section>
      )}

      {compactMode && (
        <section
          id="overviewControls"
          aria-label="Filtrar negócios"
          class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-panel p-4"
        >
          <div class="flex flex-wrap items-center gap-3">
            <div class="min-w-[14rem] flex-1">
              <label for="overviewSearch" class="sr-only">
                Buscar negócio
              </label>
              <input
                id="overviewSearch"
                type="search"
                value={state.query}
                placeholder="Buscar por nome…"
                onInput={(event) => actions.onSearch?.(event.currentTarget.value)}
                class="h-10 w-full rounded-lg border border-pz-control bg-pz-surface px-3 text-sm text-pz-ink placeholder:text-pz-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent"
              />
            </div>
            <p id="overviewFilteredCount" role="status" class="m-0 text-[13px] text-pz-muted">
              {filteredTotal === totalCount
                ? `${totalCount} negócios`
                : `${filteredTotal} de ${totalCount} negócios`}
            </p>
          </div>
          <fieldset class="m-0 flex flex-wrap gap-2 border-0 p-0">
            <legend class="sr-only">Estado do negócio</legend>
            {STATUS_FILTERS.map((filter) => {
              const active = state.statusFilter === filter.id;
              return (
                <button
                  key={filter.id}
                  type="button"
                  data-overview-filter={filter.id}
                  aria-pressed={active}
                  onClick={() => actions.onStatusFilter?.(filter.id)}
                  class={cx(
                    'min-h-9 rounded-lg border px-3 text-[13px] font-medium transition-colors',
                    active
                      ? 'border-pz-primary bg-pz-primary text-pz-on-primary'
                      : 'border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft',
                  )}
                >
                  {filter.label}
                </button>
              );
            })}
          </fieldset>
        </section>
      )}

      {totalCount > 0 && rows.length === 0 && hasFilters && (
        <section
          id="overviewNoResults"
          class="flex flex-col items-start gap-3 rounded-xl border border-pz-line bg-pz-panel p-6"
        >
          <p class="m-0 text-sm text-pz-muted">Nenhum negócio combina com essa busca.</p>
          {actions.onClearSearch && (
            <button
              id="btnClearOverviewSearch"
              type="button"
              class={secondary}
              onClick={actions.onClearSearch}
            >
              Limpar busca
            </button>
          )}
        </section>
      )}

      {rows.length > 0 && !compactMode && (
        <ul
          id="businessCards"
          aria-labelledby="businessesHeading"
          class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-3 p-0"
        >
          {rows.map((row) => (
            <BusinessCard
              key={row.slug}
              row={row}
              userSlug={state.userSlug}
              actions={actions}
              isHomonym={duplicates.has(normalizeSearchText(row.name))}
              showLimit={showLimit(row)}
            />
          ))}
        </ul>
      )}

      {rows.length > 0 && compactMode && (
        <ul
          id="businessCards"
          data-overview-layout="compact"
          aria-labelledby="businessesHeading"
          class="m-0 flex list-none flex-col divide-y divide-pz-line rounded-xl border border-pz-line bg-pz-panel p-0"
        >
          {rows.map((row) => (
            <BusinessCompactRow
              key={row.slug}
              row={row}
              userSlug={state.userSlug}
              actions={actions}
              isHomonym={duplicates.has(normalizeSearchText(row.name))}
              showLimit={showLimit(row)}
            />
          ))}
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
        restoring={state.restoring}
        onRestore={actions.onRestore}
      />

      <QuotaDialog quota={state.quota} actions={actions} />
    </div>
  );
}
