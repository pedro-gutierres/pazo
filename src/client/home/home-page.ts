import { h } from 'preact';
import { effect } from '@preact/signals';
import type { WorkspaceHome } from '../../app/workspace-home-contract';
import type { PresetId } from '../../shared/business-presets';
import { mountScreen } from '../components';
import { dashboardContext } from '../core/context';
import { apiJson } from '../core/fetch';
import { selectNavigationTab } from '../core/router';
import { registerScreen } from '../core/screens';
import { buildWorkspaceSidebarZones } from '../core/sidebar-items';
import { currentAccess, currentUser, teamStructure } from '../core/state';
import { openBusinessRebuild } from '../creation/creation-flow';
import { dashboardMounts } from '../dashboard/mounts';
import { growToProducts } from '../business/business-growth';
import {
  HomeScreen,
  type HomeScreenActions,
  type HomeScreenState,
  type HomeShortcut,
} from './home-screen';

// Início do negócio: o estado mora aqui, a tela (home-screen.tsx) só desenha.
const state: Omit<HomeScreenState, 'shortcuts'> = {
  home: null,
  loading: false,
  error: '',
  growing: false,
};
let request: AbortController | null = null;

/** Atalhos do Início: as telas do dia a dia e do negócio, como o menu as mostra. */
function shortcuts(): HomeShortcut[] {
  const access = currentAccess.value;
  return buildWorkspaceSidebarZones({
    presetId: access?.preset_id,
    nicheTemplate: access?.niche_template ?? null,
    addons: access?.addons,
    modules: access?.modules,
    isTeam: teamStructure.value === 'team',
    canManage: currentUser.value?.canManageWorkspace === true,
  })
    .filter((zone) => zone.id === 'operation' || zone.id === 'business')
    .flatMap((zone) => zone.items)
    .filter((item) => item.tab !== 'inicio')
    .map((item) => ({ tab: item.tab, label: item.label }));
}

const actions: HomeScreenActions = {
  onOpen: (tab) => selectNavigationTab(tab),
  onRebuild: () => openBusinessRebuild(dashboardContext.workspaceSlug ?? ''),
  onGrow: (presetId) => void grow(presetId),
  onRetry: () => void loadHome(),
};

function draw() {
  const root = dashboardMounts.homeRoot;
  if (root)
    mountScreen(root, h(HomeScreen, { state: { ...state, shortcuts: shortcuts() }, actions }));
}

function update(changes: Partial<typeof state>) {
  Object.assign(state, changes);
  draw();
}

export async function loadHome(background = false) {
  if (background && request) return;
  request?.abort();
  const controller = new AbortController();
  request = controller;
  if (!state.home) update({ loading: true, error: '' });
  try {
    const home = await apiJson<WorkspaceHome>('/api/workspace/home', {
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    if (JSON.stringify(home) !== JSON.stringify(state.home) || state.error)
      update({ home, loading: false, error: '' });
  } catch (error) {
    if (controller.signal.aborted || background) return;
    update({
      loading: false,
      error: error instanceof Error ? error.message : 'Não consegui abrir o Início agora.',
    });
  } finally {
    if (request === controller) request = null;
  }
}

async function grow(presetId: PresetId) {
  if (presetId !== 'agenda_services_products') return;
  update({ growing: true });
  const grown = await growToProducts();
  update({ growing: false, ...(grown ? { home: null } : {}) });
}

if (dashboardMounts.homeRoot) {
  registerScreen('inicio', (options) => loadHome(options === true));
  // O menu e os atalhos mudam quando o acesso do negócio chega ou muda.
  effect(() => {
    void currentAccess.value;
    void teamStructure.value;
    draw();
  });
  setInterval(() => {
    if (!document.hidden && document.body.dataset.view === 'inicio') void loadHome(true);
  }, 30_000);
}
