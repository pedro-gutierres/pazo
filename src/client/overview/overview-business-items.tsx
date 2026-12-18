import { useEffect, useRef, useState } from 'preact/hooks';
import { workspacePath, workspaceShortId } from '../../shared/dashboard-navigation';
import { isReadyNicheId } from '../../shared/niche-pack-contract';
import { resolveNichePack } from '../../shared/niche-packs';
import { cx, Diamond } from '../components';
import { PazoIcon } from '../components/pazo-icon';
import {
  type OverviewActions,
  type OverviewWorkspace,
  connectionPath,
  overviewChannels,
} from './overview-shared';

export function brokenChannel(row: OverviewWorkspace) {
  return overviewChannels.find((ch) => row[ch] === 'error' || row[ch] === 'disconnected');
}

export function hasAnyConfiguredChannel(row: OverviewWorkspace) {
  return overviewChannels.some((ch) => row[ch] !== undefined && row[ch] !== 'unconfigured');
}

/** Estado do negócio em uma palavra. O que precisa de atenção leva direto para resolver. */
function statusDescriptor(row: OverviewWorkspace): {
  code: 'live' | 'paused' | 'setup' | 'attention';
  label: string;
} {
  if (
    (row.urgent_count ?? 0) > 0 ||
    (row.connections?.attention ?? 0) > 0 ||
    brokenChannel(row) ||
    row.quota.state === 'exhausted'
  )
    return { code: 'attention', label: 'Precisa de atenção' };
  if (row.ai_active) return { code: 'live', label: 'Atendendo' };
  if (hasAnyConfiguredChannel(row) || (row.connections?.connected ?? 0) > 0)
    return { code: 'paused', label: 'Pausado' };
  return { code: 'setup', label: 'Em preparação' };
}

/** Para onde o cartão leva: o que está quebrado primeiro; sem nada pendente, o negócio. */
function nextHref(row: OverviewWorkspace, userSlug: string) {
  const broken = brokenChannel(row);
  if (broken) return connectionPath(userSlug, row.slug, broken);
  if ((row.urgent_count ?? 0) > 0) return workspacePath(userSlug, row.slug, 'conversas');
  if (!row.ai_active && hasAnyConfiguredChannel(row))
    return workspacePath(userSlug, row.slug, 'atendimento');
  if (!row.ai_active) return workspacePath(userSlug, row.slug, 'inicio');
  return '/' + encodeURIComponent(userSlug) + '/' + encodeURIComponent(row.slug);
}

/** Nicho do negócio: nome e ícone do cartão. Sem nicho pronto, só o nome do negócio. */
function businessNiche(row: OverviewWorkspace) {
  if (!row.preset_id || !isReadyNicheId(row.niche_template)) return null;
  const pack = resolveNichePack(row.preset_id, row.niche_template);
  return pack.ready ? { label: pack.label, icon: pack.icon } : null;
}

/** Menu ⋯ do cartão: o que o dono faz com o negócio sem abrir. */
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
  const status = statusDescriptor(row);
  return (
    <span
      class={cx(
        'inline-flex items-center gap-2 text-[13px]',
        status.code === 'attention'
          ? 'font-medium text-pz-danger'
          : status.code === 'live'
            ? 'text-pz-ink'
            : 'text-pz-muted',
      )}
      data-business-status={status.code}
    >
      {status.code === 'live' ? (
        <Diamond size={7} class="text-pz-accent" />
      ) : (
        <span
          aria-hidden="true"
          class={cx(
            'h-1.5 w-1.5 rounded-full',
            status.code === 'attention' ? 'bg-pz-danger' : 'bg-pz-control',
          )}
        />
      )}
      {status.label}
    </span>
  );
}

/** Nome do negócio como link que cobre o cartão todo; o menu fica por cima. */
function BusinessName({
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
  const niche = businessNiche(row);
  return (
    <div class="flex min-w-0 flex-1 items-center gap-3">
      <span class="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-pz-soft text-pz-ink">
        {niche ? <PazoIcon name={niche.icon} class="h-5 w-5" /> : <Diamond size={10} />}
      </span>
      <div class="min-w-0">
        <h3 id={headingId} class="m-0 truncate text-base font-semibold text-pz-ink">
          <a
            class="text-pz-ink no-underline after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none"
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
        </h3>
        {niche && (
          <p class="m-0 truncate text-[13px] text-pz-muted" data-business-niche>
            {niche.label}
          </p>
        )}
      </div>
    </div>
  );
}

type BusinessItemProps = {
  row: OverviewWorkspace;
  userSlug: string;
  actions: OverviewActions;
  isHomonym: boolean;
  showLimit: boolean;
};

const itemFocus =
  'focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-pz-accent';

export function BusinessCard({ row, userSlug, actions, isHomonym, showLimit }: BusinessItemProps) {
  const heading = 'business-card-' + row.slug;
  return (
    <li
      class={cx(
        'relative flex flex-col gap-5 rounded-xl border border-pz-line bg-pz-panel p-5 transition-colors hover:border-pz-control',
        itemFocus,
      )}
      data-business-card={row.slug}
      aria-labelledby={heading}
    >
      <div class="flex items-start justify-between gap-3">
        <BusinessName row={row} userSlug={userSlug} headingId={heading} isHomonym={isHomonym} />
        {row.owns && <BusinessMenu row={row} actions={actions} showLimit={showLimit} />}
      </div>
      <StatusMark row={row} />
    </li>
  );
}

export function BusinessCompactRow({
  row,
  userSlug,
  actions,
  isHomonym,
  showLimit,
}: BusinessItemProps) {
  const heading = 'business-card-' + row.slug;
  return (
    <li
      class={cx(
        'relative flex items-center justify-between gap-4 px-4 py-3 hover:bg-pz-soft',
        itemFocus,
      )}
      data-business-card={row.slug}
      data-business-compact-row
      aria-labelledby={heading}
    >
      <BusinessName row={row} userSlug={userSlug} headingId={heading} isHomonym={isHomonym} />
      <div class="flex shrink-0 items-center gap-2">
        <StatusMark row={row} />
        {row.owns && <BusinessMenu row={row} actions={actions} showLimit={showLimit} />}
      </div>
    </li>
  );
}
