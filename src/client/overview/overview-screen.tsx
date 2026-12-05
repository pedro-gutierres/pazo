import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { accountOverview } from '../../account/overview-repo';
import type { SupportedChannel } from '../../channels/core/channels';
import { channelNames, connectionTab } from '../../shared/dashboard-navigation';
import {
  Badge,
  Button,
  controlClass,
  cx,
  Diamond,
  FieldShell,
  InstagramIcon,
  SelectControl,
  WhatsAppIcon,
} from '../components';

export type Overview = Awaited<ReturnType<typeof accountOverview>>;
export type OverviewWorkspace = Overview['workspaces'][number];

/** Limite mensal de respostas sendo editado; `null` com a janela fechada. */
export type OverviewQuota = {
  slug: string;
  name: string;
  limit: string;
  saving: boolean;
  error: string;
};

export type OverviewState = {
  /** Slug da conta, para montar os links de cada negócio. */
  userSlug: string;
  overview: Overview | null;
  status: string;
  error: boolean;
  period: string;
  search: string;
  filter: string;
  quota: OverviewQuota | null;
};

export type OverviewActions = {
  onPeriod: (period: string) => void;
  onSearch: (search: string) => void;
  onFilter: (filter: string) => void;
  onQuota: (slug: string) => void;
  onQuotaInput: (limit: string) => void;
  onQuotaSave: () => void;
  onQuotaClose: () => void;
};

export const initialOverviewState: OverviewState = {
  userSlug: '',
  overview: null,
  status: '',
  error: false,
  period: '30d',
  search: '',
  filter: '',
  quota: null,
};

const number = new Intl.NumberFormat('pt-BR');
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' });
const dateTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  dateStyle: 'short',
  timeStyle: 'short',
});
const states: Record<string, string> = {
  connected: 'Conectado',
  disconnected: 'Desconectado',
  error: 'Falha na conexão',
  unconfigured: 'Nunca configurado',
  unknown: 'Aguardando verificação',
  exhausted: 'Limite do negócio esgotado',
  warning: 'Mais de 80% do limite usado',
};
const channels = ['whatsapp', 'instagram'] as const;
const periods = [
  { value: 'today', label: 'Hoje' },
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: 'this_month', label: 'Este mês' },
  { value: 'last_month', label: 'Mês anterior' },
];
const filters = [
  { value: '', label: 'Todos' },
  { value: 'alerts', label: 'Com alerta' },
  { value: 'connected', label: 'Conectados' },
  { value: 'paused', label: 'IA pausada' },
];
const link =
  'font-medium text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const small = 'block text-[12px] text-pz-muted';

export function workspacePath(userSlug: string, slug: string, tab?: string) {
  return (
    '/' + encodeURIComponent(userSlug) + '/' + encodeURIComponent(slug) + '#' + (tab || 'regras')
  );
}
const connectionPath = (userSlug: string, slug: string, channel: SupportedChannel) =>
  workspacePath(userSlug, slug, connectionTab(channel));

function Panel({
  id,
  title,
  hidden,
  tools,
  children,
}: {
  id?: string;
  title: string;
  hidden?: boolean;
  tools?: ComponentChildren;
  children: ComponentChildren;
}) {
  const heading = (id ?? title.replace(/\W+/g, '')) + 'Heading';
  return (
    <section
      id={id}
      hidden={hidden}
      aria-labelledby={heading}
      class="flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5"
    >
      <div class="flex flex-wrap items-end justify-between gap-3">
        <h2 id={heading} class="m-0 mr-auto text-base font-semibold text-pz-ink">
          {title}
        </h2>
        {tools}
      </div>
      {children}
    </section>
  );
}

function Meter({
  used,
  limit,
  state = 'ok',
}: {
  used: number;
  limit: number | null;
  state?: string;
}) {
  const ratio = limit === null ? 0 : limit === 0 ? 1 : Math.min(used / limit, 1);
  return (
    <span class="flex min-w-[6rem] flex-col gap-1.5">
      <span class="tabular-nums text-pz-ink">
        {number.format(used)} / {limit === null ? 'sem limite próprio' : number.format(limit)}
      </span>
      {limit !== null && (
        <span
          role="progressbar"
          aria-label="Uso de respostas"
          aria-valuemin={0}
          aria-valuemax={Math.max(limit, 1)}
          aria-valuenow={limit === 0 ? 1 : Math.min(used, limit)}
          data-state={state}
          class="block h-1.5 w-full overflow-hidden rounded-full bg-pz-soft"
        >
          <span
            class={cx(
              'block h-full rounded-full',
              state === 'exhausted'
                ? 'bg-pz-danger'
                : state === 'warning'
                  ? 'bg-pz-attention-mark'
                  : 'bg-pz-ink',
            )}
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </span>
      )}
    </span>
  );
}

function ChannelHealth({ row, channel }: { row: OverviewWorkspace; channel: SupportedChannel }) {
  const state = row[channel] ?? 'unconfigured';
  const updatedAt = channel === 'whatsapp' ? row.health_updated_at : row.instagram_updated_at;
  const failure = state === 'disconnected' || state === 'error';
  const Icon = channel === 'instagram' ? InstagramIcon : WhatsAppIcon;
  return (
    <div class="flex flex-col gap-0.5">
      <span
        class={cx(
          'flex flex-wrap items-center gap-1.5',
          failure ? 'text-pz-danger' : 'text-pz-ink',
        )}
      >
        <Badge tone={channel}>
          <Icon size={12} />
          {channelNames[channel]}
        </Badge>
        <span>
          {' · '}
          {states[state]}
        </span>
      </span>
      {updatedAt && (
        <small class={small}>
          {dateTime.format(
            new Date(updatedAt.replace(' ', 'T') + (updatedAt.includes('T') ? '' : 'Z')),
          )}
        </small>
      )}
    </div>
  );
}

function QuotaButton({ slug, onQuota }: { slug: string; onQuota: (slug: string) => void }) {
  return (
    <button
      type="button"
      class={cx(link, 'bg-transparent p-0 text-left')}
      data-overview-quota={slug}
      onClick={() => onQuota(slug)}
    >
      Editar limite
    </button>
  );
}

function visibleRows(overview: Overview, query: string, filter: string) {
  const search = query.toLocaleLowerCase('pt-BR').trim();
  const alerts = new Set(overview.alerts.map((alert) => alert.slug));
  return overview.workspaces.filter(
    (row) =>
      row.name.toLocaleLowerCase('pt-BR').includes(search) &&
      (filter !== 'alerts' || alerts.has(row.slug)) &&
      (filter !== 'connected' || channels.some((channel) => row[channel] === 'connected')) &&
      (filter !== 'paused' || row.ai_paused),
  );
}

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
  { key: 'rule', label: 'Criar uma regra e testar no simulador', where: 'Regras', tab: 'regras' },
  { key: 'channel', label: 'Conectar o WhatsApp ou o Instagram', tab: 'whatsapp-conexao' },
  { key: 'active', label: 'Ligar a IA', where: 'Ativação', tab: 'ativacao' },
] as const;

/** Guia de primeiros passos de um negócio que ainda não está com a IA ligada. */
function FirstSteps({ row, userSlug }: { row: OverviewWorkspace; userSlug: string }) {
  const done = (key: (typeof firstStepList)[number]['key']) => key === 'created' || row.setup[key];
  const count = firstStepList.filter((step) => done(step.key)).length;
  const next = firstStepList.find((step) => !done(step.key));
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
          {count} de {firstStepList.length}
        </span>
      </div>
      <p class="m-0 text-[13px] text-pz-muted">
        Siga esta ordem para a IA começar a atender seus clientes. O guia some quando a IA estiver
        ligada.
      </p>
      <ol class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
        {firstStepList.map((step) => {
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
                <a class={link} href={workspacePath(userSlug, row.slug, step.tab)}>
                  {current ? 'Começar' : 'Abrir'}
                </a>
              )}
            </li>
          );
        })}
      </ol>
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
  const rows = overview ? visibleRows(overview, state.search, state.filter) : [];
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
  const settingUp = overview?.workspaces.filter((row) => !row.setup.active) ?? [];
  // Enquanto nenhum negócio atende e não há resultados, os números zerados só fazem ruído.
  const starting =
    Boolean(overview?.workspaces.length) &&
    settingUp.length === overview?.workspaces.length &&
    !totals?.leads &&
    !totals?.sales;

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
                  {states[alert.kind]}
                </span>
                {connection ? (
                  <a class={link} href={connectionPath(state.userSlug, row.slug, channel)}>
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
        <FirstSteps key={row.slug} row={row} userSlug={state.userSlug} />
      ))}

      <Panel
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
              <Metric label="Leads recebidos" value={number.format(totals.leads)} />
              <Metric label="Leads de anúncios" value={number.format(totals.paid)} />
              <Metric label="Leads orgânicos (sem anúncio)" value={number.format(totals.organic)} />
              <Metric label="Agendamentos criados" value={number.format(totals.appointments)} />
              <Metric label="Confirmações" value={number.format(totals.confirmed)} />
              <Metric label="Vendas registradas" value={number.format(totals.sales)} />
              <Metric label="Receita registrada" value={money.format(totals.revenue_cents / 100)} />
            </>
          )}
        </dl>
      </Panel>

      <Panel id="overviewPoolPanel" title="Respostas da IA no ciclo do plano" hidden={!pool}>
        <div id="overviewPool" class="flex flex-col gap-2 text-sm">
          {pool && (
            <>
              <Meter used={pool.used} limit={pool.limit} />
              <p class="m-0 text-[13px] text-pz-muted">
                {number.format(pool.allocated)} reservadas por limites de negócio
                {pool.available !== null
                  ? ' · ' + number.format(pool.available) + ' disponíveis'
                  : ''}
                {pool.reset_at ? ' · Renova em ' + date.format(new Date(pool.reset_at)) : ''}
              </p>
            </>
          )}
        </div>
      </Panel>

      <Panel
        id="overviewWorkspacesPanel"
        title="Negócios"
        tools={
          <div class="flex w-full flex-wrap gap-3 sm:w-auto">
            <FieldShell id="overviewSearch" label="Buscar" class="min-w-[12rem] flex-1">
              <input
                id="overviewSearch"
                type="search"
                placeholder="Nome do negócio"
                value={state.search}
                onInput={(event) => actions.onSearch(event.currentTarget.value)}
                class={cx(controlClass, 'h-11')}
              />
            </FieldShell>
            <FieldShell id="overviewFilter" label="Status" class="w-full sm:w-44">
              <SelectControl
                id="overviewFilter"
                labelledBy="overviewFilter-label"
                value={state.filter}
                options={filters}
                onChange={(event) => actions.onFilter(event.currentTarget.value)}
              />
            </FieldShell>
          </div>
        }
      >
        <div class="overflow-x-auto rounded-xl border border-pz-line">
          <table class="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr class="bg-pz-soft text-[12px] font-medium text-pz-muted">
                {['Negócio', 'Canais', 'Leads', 'Agendamentos', 'Vendas', 'Limite', 'Ações'].map(
                  (label) => (
                    <th key={label} scope="col" class="whitespace-nowrap px-3.5 py-2.5 font-medium">
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody id="overviewRows" class="divide-y divide-pz-line">
              {rows.map((row) => (
                <tr key={row.slug} class="align-top hover:bg-pz-soft/60">
                  <th scope="row" class="px-3.5 py-3 font-normal">
                    <a
                      class={cx(link, 'font-semibold')}
                      href={workspacePath(state.userSlug, row.slug)}
                    >
                      {row.name}
                    </a>
                    {row.ai_paused && (
                      <span class="mt-1 block">
                        <Badge tone="attention" marker>
                          IA pausada
                        </Badge>
                      </span>
                    )}
                    {row.pending_attendance > 0 && (
                      <a
                        data-pending-attendance={row.pending_attendance}
                        class={cx(link, 'mt-1 block text-[12px]')}
                        href={workspacePath(state.userSlug, row.slug, 'agenda')}
                      >
                        {row.pending_attendance === 1
                          ? '1 pendência'
                          : `${row.pending_attendance} pendências`}{' '}
                        na Agenda
                      </a>
                    )}
                    {row.pending_claims > 0 && (
                      <a
                        data-pending-claims={row.pending_claims}
                        class={cx(link, 'mt-1 block text-[12px]')}
                        href={workspacePath(state.userSlug, row.slug, 'crm')}
                      >
                        {row.pending_claims === 1
                          ? '1 pagamento'
                          : `${row.pending_claims} pagamentos`}{' '}
                        para conferir no Funil
                      </a>
                    )}
                  </th>
                  <td class="px-3.5 py-3">
                    <div class="flex flex-col gap-2">
                      {channels.map((channel) => (
                        <ChannelHealth key={channel} row={row} channel={channel} />
                      ))}
                    </div>
                  </td>
                  <td class="px-3.5 py-3 tabular-nums text-pz-ink">
                    {number.format(row.metrics.leads)}
                    <small class={small}>{number.format(row.metrics.paid)} via anúncio</small>
                  </td>
                  <td class="px-3.5 py-3 tabular-nums text-pz-ink">
                    {number.format(row.metrics.appointments)}
                    <small class={small}>{number.format(row.metrics.confirmed)} confirmados</small>
                  </td>
                  <td class="px-3.5 py-3 tabular-nums text-pz-ink">
                    {money.format(row.metrics.revenue_cents / 100)}
                    <small class={small}>{number.format(row.metrics.sales)} vendas</small>
                  </td>
                  <td class="px-3.5 py-3">
                    <Meter used={row.quota.used} limit={row.quota.limit} state={row.quota.state} />
                    {row.quota.state !== 'ok' && (
                      <small
                        class={cx(
                          small,
                          row.quota.state === 'exhausted' ? 'text-pz-danger' : 'text-pz-attention',
                        )}
                      >
                        {states[row.quota.state]}
                      </small>
                    )}
                  </td>
                  <td class="px-3.5 py-3">
                    <div class="flex min-w-[10rem] flex-col items-start gap-1">
                      {channels.map((channel) => {
                        const health = row[channel] ?? 'unconfigured';
                        const label =
                          health === 'unconfigured'
                            ? 'Conectar'
                            : health === 'connected'
                              ? 'Ver conexão'
                              : 'Reconectar';
                        return (
                          <a
                            key={channel}
                            class={link}
                            href={connectionPath(state.userSlug, row.slug, channel)}
                          >
                            {label} {channelNames[channel]}
                          </a>
                        );
                      })}
                      {row.owns && <QuotaButton slug={row.slug} onQuota={actions.onQuota} />}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <QuotaDialog quota={state.quota} actions={actions} />
    </div>
  );
}

/** Janela do limite mensal de respostas de um negócio. Abre quando `quota` deixa de ser nulo. */
function QuotaDialog({
  quota,
  actions,
}: {
  quota: OverviewQuota | null;
  actions: OverviewActions;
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
