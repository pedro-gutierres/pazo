import type { PresetId } from '../../shared/business-presets';
import {
  channelNames,
  normalizeSearchText,
  workspacePath,
  workspaceShortId,
} from '../../shared/dashboard-navigation';
import { cx, Diamond } from '../components';
import { PazoIcon } from '../components/pazo-icon';
import {
  type OverviewActions,
  type OverviewWorkspace,
  connectionPath,
  formatNumber,
  overviewChannels,
  overviewLinkClass,
  overviewStates,
  QuotaButton,
} from './overview-shared';

/** Número do dia de cada modelo: o que o dono quer saber ao abrir a conta. */
const DAY_NUMBER: Record<
  PresetId,
  { metric: 'appointments' | 'orders' | 'leads' | 'quotes_waiting'; one: string; many: string }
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
  quotes_services: {
    metric: 'quotes_waiting',
    one: 'orçamento esperando preço',
    many: 'orçamentos esperando preço',
  },
};

function businessUrl(userSlug: string, slug: string) {
  return '/' + encodeURIComponent(userSlug) + '/' + encodeURIComponent(slug);
}

export function brokenChannel(row: OverviewWorkspace) {
  return overviewChannels.find((ch) => row[ch] === 'error' || row[ch] === 'disconnected');
}

export function hasAnyConfiguredChannel(row: OverviewWorkspace) {
  return overviewChannels.some((ch) => row[ch] !== undefined && row[ch] !== 'unconfigured');
}

function statusDescriptor(row: OverviewWorkspace): {
  code: 'live' | 'paused' | 'setup' | 'attention';
  label: string;
} {
  if ((row.urgent_count ?? 0) > 0) return { code: 'attention', label: 'Caso urgente aberto' };
  if ((row.connections?.attention ?? 0) > 0 || brokenChannel(row)) {
    return { code: 'attention', label: 'Conexão precisa de atenção' };
  }
  if (row.ai_active) {
    const conn = row.connections;
    if (conn && conn.connected > 1 && conn.ai_enabled > 0 && conn.ai_enabled < conn.connected) {
      return { code: 'live', label: `${conn.ai_enabled} de ${conn.connected} com IA ligada` };
    }
    return { code: 'live', label: 'IA atendendo' };
  }
  if (hasAnyConfiguredChannel(row) || (row.connections?.connected ?? 0) > 0) {
    return { code: 'paused', label: 'IA pausada' };
  }
  return { code: 'setup', label: 'Em preparação' };
}

/** O que fazer agora neste negócio; sem nada pendente, só abrir. */
function pendingAction(
  row: OverviewWorkspace,
  userSlug: string,
): { label: string; href: string; pending: boolean } {
  const broken = brokenChannel(row);
  if (broken) {
    return {
      label: `Reconectar ${channelNames[broken]}`,
      href: connectionPath(userSlug, row.slug, broken),
      pending: true,
    };
  }
  if ((row.urgent_count ?? 0) > 0) {
    return {
      label: 'Ver caso urgente',
      href: workspacePath(userSlug, row.slug, 'conversas'),
      pending: true,
    };
  }
  if (!row.ai_active && !hasAnyConfiguredChannel(row)) {
    return {
      label: 'Continuar de onde parei',
      href: workspacePath(userSlug, row.slug, 'inicio'),
      pending: true,
    };
  }
  if (!row.ai_active) {
    return {
      label: 'Ligar a IA',
      href: workspacePath(userSlug, row.slug, 'atendimento'),
      pending: true,
    };
  }
  return { label: 'Abrir negócio', href: businessUrl(userSlug, row.slug), pending: false };
}

function BusinessIdentity({
  row,
  userSlug,
  headingId,
  isHomonym,
}: {
  row: OverviewWorkspace;
  userSlug: string;
  headingId: string;
  isHomonym: boolean;
}) {
  const publicName =
    row.public_name && normalizeSearchText(row.public_name) !== normalizeSearchText(row.name)
      ? row.public_name
      : null;
  return (
    <div class="min-w-0 flex-1">
      <h3 id={headingId} class="m-0 break-words text-base font-semibold text-pz-ink">
        <a
          class="text-pz-ink no-underline hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
          href={businessUrl(userSlug, row.slug)}
        >
          {row.name}
        </a>
      </h3>
      {(publicName || isHomonym) && (
        <p class="m-0 mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-pz-muted">
          {publicName && <span data-business-public-name>{publicName}</span>}
          {isHomonym && (
            <span
              data-business-short-id={workspaceShortId(row.slug)}
              class="rounded bg-pz-soft px-1.5 py-0.5 font-mono text-[11px] text-pz-muted"
            >
              #{workspaceShortId(row.slug)}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

export function BusinessCard({
  row,
  userSlug,
  actions,
  isHomonym,
  showLimit,
}: {
  row: OverviewWorkspace;
  userSlug: string;
  actions: OverviewActions;
  isHomonym: boolean;
  showLimit: boolean;
}) {
  const day = row.preset_id ? DAY_NUMBER[row.preset_id] : null;
  const count = day ? row.metrics[day.metric] : 0;
  const live = row.ai_active;
  const status = statusDescriptor(row);
  const next = pendingAction(row, userSlug);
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
        <BusinessIdentity row={row} userSlug={userSlug} headingId={heading} isHomonym={isHomonym} />
        <span
          class={cx(
            'inline-flex shrink-0 items-center gap-1.5 text-[13px]',
            status.code === 'attention'
              ? 'font-medium text-pz-danger'
              : live
                ? 'text-pz-ink'
                : 'text-pz-muted',
          )}
          data-business-status={live ? 'live' : status.code}
        >
          {live && <Diamond size={6} class="text-pz-accent" />}
          {status.label}
        </span>
      </div>

      {live && day && (
        <p class="m-0 text-sm text-pz-muted" data-business-day>
          <strong class="mr-1 text-[22px] font-semibold tabular-nums text-pz-ink">
            {formatNumber.format(count)}
          </strong>
          {count === 1 ? day.one : day.many}
        </p>
      )}

      {next.pending && !brokenChannel(row) && (
        <a class={cx(overviewLinkClass, 'self-start text-sm')} href={next.href} data-business-next>
          {next.label}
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

      {row.owns && (quotaAlert || showLimit) && (
        <div
          class={cx(
            'flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]',
            quotaAlert ? 'text-pz-attention' : 'text-pz-muted',
          )}
        >
          {quotaAlert && <span>{overviewStates[row.quota.state]}</span>}
          {showLimit && <QuotaButton slug={row.slug} onQuota={actions.onQuota} />}
        </div>
      )}
    </li>
  );
}

export function BusinessCompactRow({
  row,
  userSlug,
  actions,
  isHomonym,
  showLimit,
}: {
  row: OverviewWorkspace;
  userSlug: string;
  actions: OverviewActions;
  isHomonym: boolean;
  showLimit: boolean;
}) {
  const status = statusDescriptor(row);
  const next = pendingAction(row, userSlug);
  const heading = 'business-card-' + row.slug;
  const quotaAlert = row.quota.state !== 'ok';
  const day = row.preset_id ? DAY_NUMBER[row.preset_id] : null;
  const count = day ? row.metrics[day.metric] : 0;
  return (
    <li
      class="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
      data-business-card={row.slug}
      data-business-compact-row
      aria-labelledby={heading}
    >
      <BusinessIdentity row={row} userSlug={userSlug} headingId={heading} isHomonym={isHomonym} />
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px]">
        <span
          class={cx(
            'inline-flex items-center gap-1.5',
            status.code === 'attention'
              ? 'font-medium text-pz-danger'
              : row.ai_active
                ? 'text-pz-ink'
                : 'text-pz-muted',
          )}
          data-business-status={row.ai_active ? 'live' : status.code}
        >
          {row.ai_active && <Diamond size={6} class="text-pz-accent" />}
          {status.label}
        </span>
        {row.ai_active && day && (
          <span class="text-pz-muted tabular-nums" data-business-day>
            {formatNumber.format(count)} {count === 1 ? day.one : day.many}
          </span>
        )}
        {quotaAlert && <span class="text-pz-attention">{overviewStates[row.quota.state]}</span>}
      </div>
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <a
          class={cx(overviewLinkClass, 'inline-flex min-h-10 items-center')}
          href={next.href}
          data-business-next
        >
          {next.label}
        </a>
        {row.owns && showLimit && <QuotaButton slug={row.slug} onQuota={actions.onQuota} />}
      </div>
    </li>
  );
}
