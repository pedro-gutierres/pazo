import { effect } from '@preact/signals';
import { mountScreen } from '../components/mount';
import { sidebarWorkspaceOpen } from './state';
import { CheckIcon, ChevronIcon, PlusIcon, WorkspaceIcon } from '../components/icons';
import {
  availableWorkspaces,
  canCreateWorkspace,
  closeWorkspaceDropdown,
  currentSidebarWorkspace,
  openCreateWorkspaceModal,
  type SidebarWorkspace,
} from './workspaces';

type WorkspaceSelectorProps = {
  workspaces: SidebarWorkspace[] | null;
  selected: SidebarWorkspace | undefined;
  open: boolean;
  canCreate: boolean;
  toggle: () => void;
  select: (slug: string) => void;
  create: () => void;
};

export function WorkspaceSelector({
  workspaces,
  selected,
  open,
  canCreate,
  toggle,
  select,
  create,
}: WorkspaceSelectorProps) {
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
        <span id="sidebarWsIcon" class="pz-ws-icon" aria-hidden="true">
          <WorkspaceIcon active={Boolean(selected)} class="pz-nav-icon" />
        </span>
        <span id="sidebarWsLabel" class="pz-ws-label">
          {selected ? selected.name || 'Meu negócio' : 'Selecione um negócio'}
        </span>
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
          {workspaces?.length === 0 && <p class="pz-ws-empty">Nenhum negócio encontrado.</p>}
        </div>
        <div id="sidebarCreateWorkspaceWrap" class="pz-ws-create" hidden={!canCreate}>
          <button
            id="sidebarBtnCreateWorkspace"
            type="button"
            class="pz-ws-option"
            onClick={create}
          >
            <PlusIcon />
            <span>Criar novo negócio</span>
          </button>
        </div>
      </div>
    </>
  );
}

export function mountWorkspaceSelector(select: WorkspaceSelectorProps['select']) {
  const root = document.getElementById('sidebarWorkspaceWrapper');
  if (!root) return;
  document.addEventListener('click', (event) => {
    if (event.target instanceof Node && !root.contains(event.target)) closeWorkspaceDropdown();
  });
  effect(() => {
    mountScreen(
      root,
      <WorkspaceSelector
        workspaces={availableWorkspaces.value}
        selected={currentSidebarWorkspace()}
        open={sidebarWorkspaceOpen.value}
        canCreate={canCreateWorkspace.value}
        toggle={() => {
          sidebarWorkspaceOpen.value = !sidebarWorkspaceOpen.value;
        }}
        select={select}
        create={() => {
          closeWorkspaceDropdown();
          openCreateWorkspaceModal();
        }}
      />,
    );
  });
}
