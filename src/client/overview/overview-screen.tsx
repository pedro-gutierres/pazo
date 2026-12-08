import { BUSINESS_PRESETS, type CreatablePresetId } from '../../shared/business-presets';
import { channelNames } from '../../shared/dashboard-navigation';
import { cx, Diamond } from '../components';
import { PazoIcon } from '../components/pazo-icon';
import { QuotaDialog } from './overview-quota-modal';
import {
  type Overview,
  type OverviewActions,
  type OverviewQuota,
  type OverviewState,
  type OverviewWorkspace,
  connectionPath,
  formatDate,
  formatNumber,
  initialOverviewState,
  overviewChannels,
  overviewLinkClass,
  overviewStates,
  QuotaButton,
  UsageMeter,
  workspacePath,
} from './overview-shared';

export { initialOverviewState, workspacePath };
export type { Overview, OverviewActions, OverviewQuota, OverviewState, OverviewWorkspace };

const primary =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

/** Número do dia de cada modelo: o que o dono quer saber ao abrir a conta. */
const DAY_NUMBER: Record<
  CreatablePresetId,
  { metric: 'appointments' | 'orders' | 'leads'; one: string; many: string }
> = {
  agenda_services: {
    metric: 'appointments',
    one: 'horário marcado hoje',
    many: 'horários marcados hoje',
  },
  agenda_services_products: {
    metric: 'appointments',
    one: 'horário marcado hoje',
    many: 'horários marcados hoje',
  },
  orders_menu: { metric: 'orders', one: 'pedido hoje', many: 'pedidos hoje' },
  orders_retail: { metric: 'orders', one: 'pedido hoje', many: 'pedidos hoje' },
  link_sales: { metric: 'leads', one: 'contato novo hoje', many: 'contatos novos hoje' },
  consultive_leads: { metric: 'leads', one: 'contato novo hoje', many: 'contatos novos hoje' },
};

const OFFER_TABS = {
  services: 'catalogo/servicos',
  products: 'catalogo/produtos',
  menu: 'catalogo/produtos',
} as const;

/** Próximo passo de um negócio que ainda não está com a IA atendendo. */
function nextStepTab(row: OverviewWorkspace): string {
  if (!row.setup.settings) return 'workspace-settings';
  if (!row.setup.catalog) {
    const page = row.preset_id ? BUSINESS_PRESETS[row.preset_id].offerPages[0]?.page : undefined;
    return page ? OFFER_TABS[page] : 'atendimento';
  }
  if (!row.setup.rule) return 'atendimento';
  if (!row.setup.channel) return 'conexoes/whatsapp';
  return 'atendimento';
}

function businessUrl(userSlug: string, slug: string) {
  return '/' + encodeURIComponent(userSlug) + '/' + encodeURIComponent(slug);
}

function BusinessCard({
  row,
  userSlug,
  actions,
}: {
  row: OverviewWorkspace;
  userSlug: string;
  actions: OverviewActions;
}) {
  const day = row.preset_id ? DAY_NUMBER[row.preset_id] : null;
  const count = day ? row.metrics[day.metric] : 0;
  const status = !row.setup.active
    ? 'Falta pouco para a IA atender'
    : row.ai_paused
      ? 'IA pausada'
      : 'IA atendendo';
  const live = row.setup.active && !row.ai_paused;
  const channels = overviewChannels.filter((channel) => row[channel] !== 'unconfigured');
  const quotaAlert = row.quota.state !== 'ok';
  const heading = 'business-card-' + row.slug;
  return (
    <li
      class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5"
      data-business-card={row.slug}
      aria-labelledby={heading}
    >
      <div class="flex items-start justify-between gap-3">
        <h3 id={heading} class="m-0 min-w-0 text-base font-semibold text-pz-ink">
          <a
            class="block truncate text-pz-ink no-underline hover:underline"
            href={businessUrl(userSlug, row.slug)}
          >
            {row.name}
          </a>
        </h3>
        <span
          class={cx(
            'inline-flex shrink-0 items-center gap-1.5 text-[13px]',
            live ? 'text-pz-ink' : 'text-pz-muted',
          )}
          data-business-status={live ? 'live' : row.setup.active ? 'paused' : 'setup'}
        >
          {live && <Diamond size={6} class="text-pz-accent" />}
          {status}
        </span>
      </div>

      {row.setup.active && day && (
        <p class="m-0 text-sm text-pz-muted" data-business-day>
          <strong class="mr-1 text-[22px] font-semibold tabular-nums text-pz-ink">
            {formatNumber.format(count)}
          </strong>
          {count === 1 ? day.one : day.many}
        </p>
      )}

      {!row.setup.active && (
        <a
          class={cx(overviewLinkClass, 'self-start text-sm')}
          href={workspacePath(userSlug, row.slug, nextStepTab(row))}
          data-business-next
        >
          Continuar de onde parei
        </a>
      )}

      {channels.length > 0 && (
        <ul class="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
          {channels.map((channel) => {
            const state = row[channel] ?? 'unknown';
            const broken = state === 'disconnected' || state === 'error';
            return (
              <li
                key={channel}
                class="flex flex-wrap items-center gap-x-2"
                data-business-channel={channel}
                data-state={state}
              >
                <PazoIcon name={channel} class="h-3.5 w-3.5" />
                <span class={broken ? 'text-pz-danger' : 'text-pz-muted'}>
                  {channelNames[channel]} · {overviewStates[state] ?? overviewStates.unknown}
                </span>
                {broken && (
                  <a class={overviewLinkClass} href={connectionPath(userSlug, row.slug, channel)}>
                    Reconectar
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {row.owns && (
        <div
          class={cx(
            'flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]',
            quotaAlert ? 'text-pz-attention' : 'text-pz-muted',
          )}
        >
          {quotaAlert && <span>{overviewStates[row.quota.state]}</span>}
          <QuotaButton slug={row.slug} onQuota={actions.onQuota} />
        </div>
      )}

      {row.can_rebuild && (
        <button
          type="button"
          data-rebuild-business={row.slug}
          class="self-start bg-transparent p-0 text-[13px] text-pz-muted underline underline-offset-2 hover:text-pz-ink"
          onClick={() => actions.onRebuild(row.slug)}
        >
          Não era bem isso? Conte de novo
        </button>
      )}
    </li>
  );
}

/** Meus negócios: os negócios da conta em cartões, ou o convite para o primeiro. */
export function OverviewScreen({
  state,
  actions,
}: {
  state: OverviewState;
  actions: OverviewActions;
}) {
  const { overview } = state;
  const rows = overview?.workspaces ?? [];
  const empty = Boolean(overview) && rows.length === 0;
  const pool = overview?.pool;

  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 id="businessesHeading" class="m-0 text-xl font-semibold text-pz-ink">
          Meus negócios
        </h2>
        {state.canCreate && rows.length > 0 && (
          <button type="button" id="btnNewBusiness" class={primary} onClick={actions.onCreate}>
            <PazoIcon name="plus" class="h-4 w-4" />
            Novo negócio
          </button>
        )}
      </div>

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
            Com o que você trabalha?
          </h3>
          {state.canCreate ? (
            <button
              id="btnCreateFirstWorkspace"
              type="button"
              class={primary}
              onClick={actions.onCreate}
            >
              Começar
            </button>
          ) : (
            <p class="m-0 text-[15px] text-pz-muted">
              Peça a quem cuida da equipe para liberar um negócio para você.
            </p>
          )}
        </section>
      )}

      {pool && rows.length > 0 && (
        <section
          id="overviewPoolPanel"
          aria-labelledby="overviewPoolHeading"
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pz-line bg-pz-panel px-4 py-3 text-sm"
        >
          <h3 id="overviewPoolHeading" class="m-0 text-sm font-semibold text-pz-ink">
            Respostas da IA neste ciclo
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

      {rows.length > 0 && (
        <ul
          id="businessCards"
          aria-labelledby="businessesHeading"
          class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-3 p-0"
        >
          {rows.map((row) => (
            <BusinessCard key={row.slug} row={row} userSlug={state.userSlug} actions={actions} />
          ))}
        </ul>
      )}
      <QuotaDialog quota={state.quota} actions={actions} />
    </div>
  );
}
