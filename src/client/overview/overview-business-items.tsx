import { useEffect, useRef, useState } from 'preact/hooks';
import { workspacePath, workspaceShortId } from '../../shared/dashboard-navigation';
import { Avatar, cx, Diamond } from '../components';
import { PazoIcon } from '../components/pazo-icon';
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

/** Menu ⋯ da linha: o que o dono faz com o negócio sem abrir. */
function BusinessMenu({
  row,
  actions,
  showLimit,
}: {
  row: OverviewWorkspace;
  actions: OverviewActions;
  showLimit: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Ao lado direito do ⋯; perto da borda da tela, do lado esquerdo dele.
  const [toLeft, setToLeft] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const menuId = 'business-menu-' + row.slug;
  const choose = (action: () => void) => {
    setOpen(false);
    action();
  };
  return (
    <div ref={box} class="relative z-10 shrink-0">
      <button
        ref={trigger}
        type="button"
        data-business-menu-trigger
        class="grid h-9 w-9 place-items-center rounded-lg text-pz-muted hover:bg-pz-soft hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
        aria-label={`Opções de ${row.name}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          if (!open)
            setToLeft(window.innerWidth - (box.current?.getBoundingClientRect().right ?? 0) < 190);
          setOpen(!open);
        }}
      >
        <PazoIcon name="more" class="h-5 w-5" />
      </button>
      {/* Abre colado ao ⋯, com o mesmo efeito curto ao abrir e ao fechar. */}
      <div
        id={menuId}
        data-open={open}
        inert={!open}
        class={cx(
          'absolute z-20 flex w-max flex-col rounded-lg border border-pz-line bg-pz-panel p-1 shadow-md',
          'transition-[opacity,transform,visibility] duration-150 ease-out motion-reduce:transition-none',
          toLeft
            ? 'right-full top-0 mr-1 origin-top-right'
            : 'left-full top-0 ml-1 origin-top-left',
          open ? 'visible scale-100 opacity-100' : 'invisible scale-95 opacity-0',
        )}
      >
        {showLimit && (
          <button
            type="button"
            class={menuItem}
            data-overview-quota={row.slug}
            onClick={() => choose(() => actions.onQuota(row.slug))}
          >
            Limite de respostas
          </button>
        )}
        <button
          type="button"
          class={menuItem}
          data-archive-business={row.slug}
          onClick={() => choose(() => actions.onArchive?.(row.slug))}
        >
          Arquivar
        </button>
      </div>
    </div>
  );
}

const menuItem =
  'rounded-md px-2.5 py-1.5 text-left text-[13px] leading-5 text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent';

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
    <li class={rowClass} data-business-card={row.slug} aria-labelledby={heading}>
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
      {row.owns && <BusinessMenu row={row} actions={actions} showLimit={showLimit} />}
    </li>
  );
}

/** Criar negócio é mais uma linha da lista, com o losango ainda vazio. */
export function NewBusinessRow({ onCreate }: { onCreate: () => void }) {
  return (
    <li class={rowClass}>
      <span
        aria-hidden="true"
        class="grid h-9 w-9 shrink-0 rotate-45 place-items-center rounded-[30%] border border-dashed border-pz-control text-pz-muted"
      >
        <PazoIcon name="plus" class="h-4 w-4 -rotate-45" />
      </span>
      <button
        type="button"
        id="btnNewBusiness"
        class="flex-1 text-left text-[15px] font-medium text-pz-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
        onClick={onCreate}
      >
        Novo negócio
      </button>
    </li>
  );
}

const rowClass = cx(
  'relative flex min-h-[76px] items-center gap-5 px-5 py-3 transition-colors hover:bg-pz-soft',
  'first:rounded-t-xl last:rounded-b-xl',
  'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-pz-accent',
);
