import { workspacePath, workspaceShortId } from '../../shared/dashboard-navigation';
import { Avatar, cx, Diamond } from '../components';
import { AddRow, RowMenu, rowClass, rowLinkClass } from '../components/row-list';
import {
  brokenChannel,
  businessStatus,
  type BusinessStatus,
  hasConfiguredChannel,
} from '../../app/workspace/overview-contract';
import { type OverviewActions, type OverviewWorkspace, connectionPath } from './overview-shared';

const STATUS_LABELS: Record<BusinessStatus, string> = {
  attention: 'Precisa de atenção',
  live: 'Atendendo',
  paused: 'Pausado',
  setup: 'Em preparação',
};

/** Para onde a linha leva: o que está quebrado primeiro; sem nada pendente, o negócio. */
function nextHref(row: OverviewWorkspace, userSlug: string) {
  const broken = brokenChannel(row);
  if (broken) return connectionPath(userSlug, row.slug, broken);
  if ((row.urgent_count ?? 0) > 0) return workspacePath(userSlug, row.slug, 'conversas');
  if (!row.ai_active && hasConfiguredChannel(row))
    return workspacePath(userSlug, row.slug, 'atendimento');
  if (!row.ai_active) return workspacePath(userSlug, row.slug, 'inicio');
  return '/' + encodeURIComponent(userSlug) + '/' + encodeURIComponent(row.slug);
}

function StatusMark({ row }: { row: OverviewWorkspace }) {
  const status = businessStatus(row);
  return (
    <span
      class={cx(
        'inline-flex items-center gap-2 text-[13px]',
        status === 'attention'
          ? 'font-medium text-pz-danger'
          : status === 'live'
            ? 'text-pz-ink'
            : 'text-pz-muted',
      )}
      data-business-status={status}
    >
      {status === 'live' ? (
        <Diamond size={7} class="text-pz-accent" />
      ) : (
        <span
          aria-hidden="true"
          class={cx(
            'h-1.5 w-1.5 rounded-full',
            status === 'attention' ? 'bg-pz-danger' : 'bg-pz-control',
          )}
        />
      )}
      {STATUS_LABELS[status]}
    </span>
  );
}

/** Um negócio por linha: iniciais, nome e estado. O nome é um link que cobre a linha toda. */
export function BusinessRow({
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
  const heading = 'business-' + row.slug;
  return (
    <li class={cx(rowClass, rowLinkClass)} data-business-card={row.slug} aria-labelledby={heading}>
      <span aria-hidden="true" class="flex">
        <Avatar name={row.name} tone="panel" />
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <h2 id={heading} class="m-0 truncate text-[15px] font-semibold text-pz-ink">
          <a
            class="text-pz-ink no-underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
            href={nextHref(row, userSlug)}
          >
            {row.name}
          </a>
          {isHomonym && (
            <span
              data-business-short-id={workspaceShortId(row.slug)}
              class="ml-2 rounded bg-pz-soft px-1.5 py-0.5 font-mono text-[11px] font-normal text-pz-muted"
            >
              #{workspaceShortId(row.slug)}
            </span>
          )}
        </h2>
        <StatusMark row={row} />
      </div>
      {row.owns && (
        <RowMenu
          id={'business-menu-' + row.slug}
          label={`Opções de ${row.name}`}
          trigger={{ 'data-business-menu-trigger': true }}
          items={[
            ...(showLimit
              ? [
                  {
                    label: 'Limite de respostas',
                    data: { 'data-overview-quota': row.slug },
                    onSelect: () => actions.onQuota(row.slug),
                  },
                ]
              : []),
            {
              label: 'Arquivar',
              data: { 'data-archive-business': row.slug },
              onSelect: () => actions.onArchive?.(row.slug),
            },
          ]}
        />
      )}
    </li>
  );
}

export function NewBusinessRow({ onCreate }: { onCreate: () => void }) {
  return <AddRow id="btnNewBusiness" label="Novo negócio" onClick={onCreate} />;
}
