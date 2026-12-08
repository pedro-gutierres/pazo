import { businessVerticals } from '../../shared/business-presets';
import { channelNames } from '../../shared/dashboard-navigation';
import {
  getClientVertical,
  isVerticalId,
  verticalUsesChannelRules,
} from '../../shared/vertical-contract';
import { cx, Diamond, FieldShell, SelectControl } from '../components';
import { QuotaDialog } from './overview-quota-modal';
import {
  type Overview,
  type OverviewActions,
  type OverviewQuota,
  type OverviewState,
  type OverviewWorkspace,
  connectionPath,
  formatDate,
  formatMoney,
  formatNumber,
  initialOverviewState,
  OverviewPanel,
  overviewLinkClass,
  overviewStates,
  QuotaButton,
  UsageMeter,
  visibleOverviewRows,
  workspacePath,
} from './overview-shared';
import { OverviewWorkspacesSection } from './overview-workspaces-section';

export { initialOverviewState, workspacePath };
export type { Overview, OverviewActions, OverviewQuota, OverviewState, OverviewWorkspace };

const periods = [
  { value: 'today', label: 'Hoje' },
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: 'this_month', label: 'Este mês' },
  { value: 'last_month', label: 'Mês anterior' },
];

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div class="flex flex-col gap-1.5 rounded-xl border border-pz-line bg-pz-bg p-3.5">
      <dt class="text-[12px] font-medium text-pz-muted">{label}</dt>
      <dd class="m-0 text-[22px] font-semibold leading-tight tracking-tight tabular-nums text-pz-ink">
        {value}
      </dd>
    </div>
  );
}

export const firstStepList = [
  { key: 'created', label: 'Criar seu negócio' },
  {
    key: 'settings',
    label: 'Contar sobre o negócio',
    where: 'Configurações',
    tab: 'workspace-settings',
  },
  {
    key: 'catalog',
    label: 'Cadastrar o que você oferece',
    where: 'Catálogo',
    tab: 'catalogo/servicos',
  },
  {
    key: 'rule',
    label: 'Preparar o atendimento e testar como cliente',
    where: 'Atendimento',
    tab: 'atendimento',
  },
  { key: 'channel', label: 'Conectar o WhatsApp ou o Instagram', tab: 'conexoes/whatsapp' },
  { key: 'active', label: 'Ligar a IA', where: 'Atendimento', tab: 'atendimento' },
] as const;

/** Guia de primeiros passos de um negócio que ainda não está com a IA ligada. */
function FirstSteps({
  row,
  userSlug,
  onRebuild,
}: {
  row: OverviewWorkspace;
  userSlug: string;
  onRebuild: (slug: string) => void;
}) {
  const verticalId = isVerticalId(row.vertical) ? row.vertical : undefined;
  const verticalDef = verticalId ? getClientVertical(verticalId) : undefined;
  const shared = verticalId ? !verticalUsesChannelRules(verticalId) : false;
  const catalogMenu = verticalDef?.menu.find((entry) => entry.id === 'catalogo');
  const steps = firstStepList.map((step) => {
    if (!shared) return step;
    if (step.key === 'rule')
      return {
        key: step.key,
        label: 'Escolher o que a IA oferece e testar',
        where: 'Atendimento',
        tab: 'atendimento',
      };
    if (step.key === 'catalog' && catalogMenu)
      return {
        ...step,
        where: verticalDef?.vocabulary.catalogLabel ?? catalogMenu.label,
        tab: catalogMenu.tab,
      };
    return step;
  });
  const done = (key: (typeof firstStepList)[number]['key']) => key === 'created' || row.setup[key];
  const count = steps.filter((step) => done(step.key)).length;
  const next = steps.find((step) => !done(step.key));
  const heading = 'overviewFirstSteps-' + row.slug;
  return (
    <section
      aria-labelledby={heading}
      data-first-steps={row.slug}
      class="flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5"
    >
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={heading} class="m-0 text-base font-semibold text-pz-ink">
          Primeiros passos · {row.name}
        </h2>
        <span class="text-[13px] tabular-nums text-pz-muted">
          {count} de {steps.length}
        </span>
      </div>
      <p class="m-0 text-[13px] text-pz-muted">
        Siga esta ordem para a IA começar a atender seus clientes. O guia some quando a IA estiver
        ligada.
      </p>
      <ol class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
        {steps.map((step) => {
          const complete = done(step.key);
          const current = step === next;
          return (
            <li
              key={step.key}
              class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm"
              data-step={step.key}
              data-done={String(complete)}
            >
              <span
                aria-hidden="true"
                class={cx(
                  'grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold',
                  complete
                    ? 'border-pz-ink bg-pz-ink text-pz-on-primary'
                    : 'border-pz-control text-pz-muted',
                )}
              >
                {complete ? '✓' : current ? <Diamond size={6} class="text-pz-accent" /> : ''}
              </span>
              <span
                class={cx(
                  'mr-auto',
                  complete ? 'text-pz-muted line-through decoration-pz-control' : 'text-pz-ink',
                  current && 'font-semibold',
                )}
              >
                {step.label}
                {'where' in step && <span class="text-pz-muted font-normal"> ({step.where})</span>}
                <span class="sr-only">{complete ? ' — concluído' : ' — pendente'}</span>
              </span>
              {!complete && 'tab' in step && (
                <a class={overviewLinkClass} href={workspacePath(userSlug, row.slug, step.tab)}>
                  {current ? 'Começar' : 'Abrir'}
                </a>
              )}
            </li>
          );
        })}
      </ol>
      {row.can_rebuild && (
        <button
          type="button"
          data-rebuild-business={row.slug}
          class="self-start text-[13px] text-pz-muted underline underline-offset-2 hover:text-pz-ink"
          onClick={() => onRebuild(row.slug)}
        >
          Não era bem isso? Conte de novo
        </button>
      )}
    </section>
  );
}

/** Visão geral da conta: alertas, resultados do período, cota e a lista de workspaces. */
export function OverviewScreen({
  state,
  actions,
}: {
  state: OverviewState;
  actions: OverviewActions;
}) {
  const { overview } = state;
  const rows = overview ? visibleOverviewRows(overview, state.search, state.filter) : [];
  const status = overview
    ? state.error
      ? state.status
      : rows.length
        ? ''
        : overview.workspaces.length
          ? 'Nenhum negócio corresponde aos filtros.'
          : 'Você ainda não gerencia nenhum negócio.'
    : state.status;
  const byslug = new Map(overview?.workspaces.map((row) => [row.slug, row]) ?? []);
  const totals = overview?.totals;
  const pool = overview?.pool;
  const followupCandidates =
    overview?.workspaces.filter(
      (row) => row.setup.active && row.metrics.leads > 0 && !row.addons?.includes('followup'),
    ) ?? [];
  const settingUp = overview?.workspaces.filter((row) => !row.setup.active) ?? [];
  const hasOrdersWorkspace =
    overview?.workspaces.some((row) => businessVerticals(row).includes('orders')) ?? false;
  // Enquanto nenhum negócio atende e não há resultados, os números zerados só fazem ruído.
  const starting =
    Boolean(overview?.workspaces.length) &&
    settingUp.length === overview?.workspaces.length &&
    !totals?.leads &&
    !totals?.sales &&
    !totals?.orders;

  return (
    <div class="mx-auto flex w-full max-w-[85rem] flex-col gap-4">
      <p
        id="overviewStatus"
        role="status"
        class={cx('m-0 text-[13px]', state.error ? 'text-pz-danger' : 'text-pz-muted')}
        hidden={!status}
      >
        {status}
      </p>

      <section
        id="overviewAlertPanel"
        hidden={!overview?.alerts.length}
        aria-labelledby="overviewAlertHeading"
        class="flex flex-col gap-2 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5"
      >
        <h2
          id="overviewAlertHeading"
          class="m-0 flex items-center gap-2 text-base font-semibold text-pz-ink"
        >
          <span aria-hidden="true" class="h-2 w-2 rotate-45 rounded-[1px] bg-pz-danger" />
          Alertas operacionais
        </h2>
        <ul id="overviewAlerts" class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
          {overview?.alerts.map((alert, index) => {
            const row = byslug.get(alert.slug);
            if (!row) return null;
            const connection = alert.kind === 'error' || alert.kind === 'disconnected';
            const channel =
              'channel' in alert && alert.channel === 'instagram' ? 'instagram' : 'whatsapp';
            return (
              <li
                key={alert.slug + alert.kind + index}
                class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm"
              >
                <strong class="mr-auto font-semibold text-pz-ink">{row.name}</strong>
                <span class={connection ? 'text-pz-danger' : 'text-pz-attention'}>
                  {connection ? channelNames[channel] + ' · ' : ''}
                  {overviewStates[alert.kind]}
                </span>
                {connection ? (
                  <a
                    class={overviewLinkClass}
                    href={connectionPath(state.userSlug, row.slug, channel)}
                  >
                    Reconectar {channelNames[channel]}
                  </a>
                ) : (
                  row.owns && <QuotaButton slug={row.slug} onQuota={actions.onQuota} />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {settingUp.map((row) => (
        <FirstSteps
          key={row.slug}
          row={row}
          userSlug={state.userSlug}
          onRebuild={actions.onRebuild}
        />
      ))}

      {followupCandidates.length > 0 && (
        <section
          id="overviewSuggestions"
          aria-labelledby="overviewSuggestionsHeading"
          class="flex flex-col gap-3 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5"
        >
          <h2 id="overviewSuggestionsHeading" class="m-0 text-base font-semibold text-pz-ink">
            Sugestões para crescer
          </h2>
          <div class="grid gap-3 sm:grid-cols-2">
            {followupCandidates.slice(0, 2).map((row) => (
              <article
                key={row.slug}
                class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pz-line bg-pz-bg p-3.5 text-sm"
              >
                <div class="min-w-0 flex-1">
                  <p class="m-0 font-semibold text-pz-ink">{row.name}</p>
                  <p class="m-0 mt-0.5 text-[13px] text-pz-muted">
                    Quer retomar automaticamente quem parou de responder?
                  </p>
                </div>
                <a
                  class={overviewLinkClass}
                  href={workspacePath(state.userSlug, row.slug, 'workspace-settings')}
                >
                  Ver ferramentas
                </a>
              </article>
            ))}
          </div>
        </section>
      )}

      <OverviewPanel
        title="Resultados"
        id="overviewResults"
        hidden={starting}
        tools={
          <FieldShell id="overviewPeriod" label="Período" class="w-full sm:w-52">
            <SelectControl
              id="overviewPeriod"
              labelledBy="overviewPeriod-label"
              value={state.period}
              options={periods}
              onChange={(event) => actions.onPeriod(event.currentTarget.value)}
            />
          </FieldShell>
        }
      >
        <dl
          id="overviewMetrics"
          class="m-0 grid grid-cols-[repeat(auto-fit,minmax(min(10.5rem,100%),1fr))] gap-3"
        >
          {totals && (
            <>
              <Metric label="Leads recebidos" value={formatNumber.format(totals.leads)} />
              <Metric label="Leads de anúncios" value={formatNumber.format(totals.paid)} />
              <Metric
                label="Leads orgânicos (sem anúncio)"
                value={formatNumber.format(totals.organic)}
              />
              <Metric
                label="Agendamentos criados"
                value={formatNumber.format(totals.appointments)}
              />
              <Metric label="Confirmações" value={formatNumber.format(totals.confirmed)} />
              {hasOrdersWorkspace && (
                <>
                  <Metric label="Pedidos" value={formatNumber.format(totals.orders)} />
                  <Metric label="Em preparo" value={formatNumber.format(totals.orders_preparing)} />
                  <Metric
                    label="Faturamento em pedidos"
                    value={formatMoney.format(totals.orders_revenue_cents / 100)}
                  />
                </>
              )}
              <Metric label="Vendas registradas" value={formatNumber.format(totals.sales)} />
              <Metric
                label="Receita registrada"
                value={formatMoney.format(totals.revenue_cents / 100)}
              />
            </>
          )}
        </dl>
      </OverviewPanel>

      <OverviewPanel
        id="overviewPoolPanel"
        title="Respostas da IA no ciclo do plano"
        hidden={!pool}
      >
        <div id="overviewPool" class="flex flex-col gap-2 text-sm">
          {pool && (
            <>
              <UsageMeter used={pool.used} limit={pool.limit} />
              <p class="m-0 text-[13px] text-pz-muted">
                {formatNumber.format(pool.allocated)} reservadas por limites de negócio
                {pool.available !== null
                  ? ' · ' + formatNumber.format(pool.available) + ' disponíveis'
                  : ''}
                {pool.reset_at ? ' · Renova em ' + formatDate.format(new Date(pool.reset_at)) : ''}
              </p>
            </>
          )}
        </div>
      </OverviewPanel>

      <OverviewWorkspacesSection
        userSlug={state.userSlug}
        rows={rows}
        search={state.search}
        filter={state.filter}
        actions={actions}
      />
      <QuotaDialog quota={state.quota} actions={actions} />
    </div>
  );
}
