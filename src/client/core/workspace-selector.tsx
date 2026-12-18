import { useEffect, useRef, useState } from 'preact/hooks';
import {
  duplicateWorkspaceNames,
  normalizeSearchText,
  workspaceShortId,
} from '../../shared/dashboard-navigation';
import { CheckIcon, ChevronIcon, WorkspaceIcon } from '../components/icons';
import type { SidebarWorkspace } from './workspaces';

export type WorkspaceSelectorProps = {
  workspaces: SidebarWorkspace[] | null;
  selected: SidebarWorkspace | undefined;
  open: boolean;
  toggle: () => void;
  select: (slug: string) => void;
  close?: () => void;
  /** Endereço de Meus negócios; ausente para quem não tem essa tela. */
  homeHref?: string;
  leaveHome?: (event: MouseEvent) => void;
};

/** Nome do negócio aberto: abre a troca entre negócios e a volta a Meus negócios. */
export function WorkspaceSelector({
  workspaces,
  selected,
  open,
  toggle,
  select,
  close,
  homeHref,
  leaveHome,
}: WorkspaceSelectorProps) {
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);

  const list = workspaces ?? [];
  const name = selected ? selected.name || 'Meu negócio' : '';
  const opens = list.length > 1 || Boolean(homeHref);
  const showSearch = list.length >= 4;
  const duplicates = duplicateWorkspaceNames(list);
  const normalizedQuery = normalizeSearchText(query);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      if (showSearch) searchRef.current?.focus();
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close?.();
          triggerRef.current?.focus();
        }
      };
      document.addEventListener('keydown', onKeyDown, true);
      return () => {
        if (typeof document !== 'undefined') {
          document.removeEventListener('keydown', onKeyDown, true);
        }
      };
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      setQuery('');
    }
  }, [open, showSearch, close]);

  const filtered = normalizedQuery
    ? list.filter((workspace) => {
        const slug = workspace.slug || workspace.id;
        return [workspace.name, workspace.public_name ?? '', slug]
          .map(normalizeSearchText)
          .some((text) => text.includes(normalizedQuery));
      })
    : list;

  const label = (
    <>
      <span id="sidebarWsIcon" class="pz-ws-icon" aria-hidden="true">
        <WorkspaceIcon active={Boolean(selected)} class="pz-nav-icon" />
      </span>
      <span id="sidebarWsLabel" class="pz-ws-label">
        {name}
      </span>
    </>
  );

  if (!opens) {
    return (
      <div id="sidebarWorkspaceBtn" class="pz-ws-button pz-ws-title" title={name}>
        {label}
      </div>
    );
  }

  return (
    <>
      <button
        id="sidebarWorkspaceBtn"
        ref={triggerRef}
        type="button"
        class="pz-ws-button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="sidebarWorkspaceDropdown"
        title={name}
        onClick={toggle}
      >
        {label}
        <span
          id="sidebarWsChevron"
          class="pz-ws-chevron"
          aria-hidden="true"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
        >
          <ChevronIcon />
        </span>
      </button>
      <div id="sidebarWorkspaceDropdown" class="pz-ws-dropdown" data-open={open} inert={!open}>
        {showSearch && (
          <div class="p-2 pb-1">
            <input
              id="sidebarWorkspaceSearch"
              ref={searchRef}
              type="search"
              aria-label="Buscar negócio"
              placeholder="Buscar negócio…"
              value={query}
              onInput={(event) => setQuery(event.currentTarget.value)}
              class="w-full rounded-md border border-pz-control bg-pz-surface px-2.5 py-1.5 text-xs text-pz-ink placeholder:text-pz-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent"
            />
          </div>
        )}
        <div id="sidebarWorkspacesList" class="pz-ws-list">
          {filtered.map((workspace) => {
            const slug = workspace.slug || workspace.id;
            const isSelected = workspace === selected;
            const publicName =
              workspace.public_name &&
              normalizeSearchText(workspace.public_name) !== normalizeSearchText(workspace.name)
                ? workspace.public_name
                : null;
            const isHomonym = duplicates.has(normalizeSearchText(workspace.name));
            return (
              <button
                key={slug}
                type="button"
                class={`pz-ws-option${isSelected ? ' is-selected' : ''}`}
                data-workspace-slug={slug}
                aria-current={isSelected ? 'true' : undefined}
                onClick={() => select(slug)}
              >
                <span class="min-w-0 flex-1 text-left">
                  <span class="block truncate">{workspace.name}</span>
                  {(publicName || isHomonym) && (
                    <span class="block truncate text-[11px] font-normal text-pz-muted">
                      {[publicName, isHomonym ? `#${workspaceShortId(slug)}` : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </span>
                {isSelected && (
                  <>
                    <span class="sr-only">Selecionado</span>
                    <CheckIcon />
                  </>
                )}
              </button>
            );
          })}
          {normalizedQuery && filtered.length === 0 && (
            <p class="m-0 px-3 py-2 text-xs text-pz-muted">Nenhum negócio encontrado.</p>
          )}
        </div>
        {homeHref && (
          <div class="pz-ws-all">
            <a id="sidebarAllBusinesses" class="pz-ws-option" href={homeHref} onClick={leaveHome}>
              Ver todos os negócios
            </a>
          </div>
        )}
      </div>
    </>
  );
}
