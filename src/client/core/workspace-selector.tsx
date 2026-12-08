import { CheckIcon, ChevronIcon, WorkspaceIcon } from '../components/icons';
import type { SidebarWorkspace } from './workspaces';

export type WorkspaceSelectorProps = {
  workspaces: SidebarWorkspace[] | null;
  selected: SidebarWorkspace | undefined;
  open: boolean;
  toggle: () => void;
  select: (slug: string) => void;
};

/** Nome do negócio aberto; com 2 ou mais negócios, vira a troca rápida entre eles. */
export function WorkspaceSelector({
  workspaces,
  selected,
  open,
  toggle,
  select,
}: WorkspaceSelectorProps) {
  const name = selected ? selected.name || 'Meu negócio' : '';
  const canSwitch = (workspaces?.length ?? 0) > 1;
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
  if (!canSwitch) {
    return (
      <div id="sidebarWorkspaceBtn" class="pz-ws-button" title={name}>
        {label}
      </div>
    );
  }
  return (
    <>
      <button
        id="sidebarWorkspaceBtn"
        type="button"
        class="pz-ws-button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="sidebarWorkspaceDropdown"
        title="Trocar de negócio"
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
      <div id="sidebarWorkspaceDropdown" class={`pz-ws-dropdown${open ? '' : ' hidden'}`}>
        <div id="sidebarWorkspacesList" class="pz-ws-list">
          {workspaces?.map((workspace) => {
            const slug = workspace.slug || workspace.id;
            return (
              <button
                key={slug}
                type="button"
                class={`pz-ws-option${workspace === selected ? ' is-selected' : ''}`}
                data-workspace-slug={slug}
                onClick={() => select(slug)}
              >
                <span class="min-w-0 flex-1 truncate">{workspace.name}</span>
                {workspace === selected && <CheckIcon />}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
