import { channelNames } from '../../shared/dashboard-navigation';
import type { SupportedChannel } from '../../shared/types';
import {
  Badge,
  controlClass,
  cx,
  FieldShell,
  InstagramIcon,
  SelectControl,
  WhatsAppIcon,
} from '../components';
import {
  type OverviewActions,
  type OverviewWorkspace,
  connectionPath,
  formatDateTime,
  formatMoney,
  formatNumber,
  OverviewPanel,
  overviewChannels,
  overviewLinkClass,
  overviewSmallClass,
  overviewStates,
  QuotaButton,
  UsageMeter,
  workspacePath,
} from './overview-shared';

const filters = [
  { value: '', label: 'Todos' },
  { value: 'alerts', label: 'Com alerta' },
  { value: 'connected', label: 'Conectados' },
  { value: 'paused', label: 'IA pausada' },
];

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
          {overviewStates[state]}
        </span>
      </span>
      {updatedAt && (
        <small class={overviewSmallClass}>
          {formatDateTime.format(
            new Date(updatedAt.replace(' ', 'T') + (updatedAt.includes('T') ? '' : 'Z')),
          )}
        </small>
      )}
    </div>
  );
}

export function OverviewWorkspacesSection({
  userSlug,
  rows,
  search,
  filter,
  actions,
}: {
  userSlug: string;
  rows: OverviewWorkspace[];
  search: string;
  filter: string;
  actions: Pick<OverviewActions, 'onSearch' | 'onFilter' | 'onQuota'>;
}) {
  return (
    <OverviewPanel
      id="overviewWorkspacesPanel"
      title="Negócios"
      tools={
        <div class="flex w-full flex-wrap gap-3 sm:w-auto">
          <FieldShell id="overviewSearch" label="Buscar" class="min-w-[12rem] flex-1">
            <input
              id="overviewSearch"
              type="search"
              placeholder="Nome do negócio"
              value={search}
              onInput={(event) => actions.onSearch(event.currentTarget.value)}
              class={cx(controlClass, 'h-11')}
            />
          </FieldShell>
          <FieldShell id="overviewFilter" label="Status" class="w-full sm:w-44">
            <SelectControl
              id="overviewFilter"
              labelledBy="overviewFilter-label"
              value={filter}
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
                    class={cx(overviewLinkClass, 'font-semibold')}
                    href={workspacePath(userSlug, row.slug)}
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
                      class={cx(overviewLinkClass, 'mt-1 block text-[12px]')}
                      href={workspacePath(userSlug, row.slug, 'agenda')}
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
                      class={cx(overviewLinkClass, 'mt-1 block text-[12px]')}
                      href={workspacePath(userSlug, row.slug, 'crm')}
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
                    {overviewChannels.map((channel) => (
                      <ChannelHealth key={channel} row={row} channel={channel} />
                    ))}
                  </div>
                </td>
                <td class="px-3.5 py-3 tabular-nums text-pz-ink">
                  {formatNumber.format(row.metrics.leads)}
                  <small class={overviewSmallClass}>
                    {formatNumber.format(row.metrics.paid)} via anúncio
                  </small>
                </td>
                <td class="px-3.5 py-3 tabular-nums text-pz-ink">
                  {formatNumber.format(row.metrics.appointments)}
                  <small class={overviewSmallClass}>
                    {formatNumber.format(row.metrics.confirmed)} confirmados
                  </small>
                </td>
                <td class="px-3.5 py-3 tabular-nums text-pz-ink">
                  {formatMoney.format(row.metrics.revenue_cents / 100)}
                  <small class={overviewSmallClass}>
                    {formatNumber.format(row.metrics.sales)} vendas
                  </small>
                </td>
                <td class="px-3.5 py-3">
                  <UsageMeter
                    used={row.quota.used}
                    limit={row.quota.limit}
                    state={row.quota.state}
                  />
                  {row.quota.state !== 'ok' && (
                    <small
                      class={cx(
                        overviewSmallClass,
                        row.quota.state === 'exhausted' ? 'text-pz-danger' : 'text-pz-attention',
                      )}
                    >
                      {overviewStates[row.quota.state]}
                    </small>
                  )}
                </td>
                <td class="px-3.5 py-3">
                  <div class="flex min-w-[10rem] flex-col items-start gap-1">
                    {overviewChannels.map((channel) => {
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
                          class={overviewLinkClass}
                          href={connectionPath(userSlug, row.slug, channel)}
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
    </OverviewPanel>
  );
}
