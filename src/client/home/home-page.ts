import { h } from 'preact';
import { effect } from '@preact/signals';
import type { HomeQuickAction, WorkspaceHome } from '../../app/workspace-home-contract';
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
import { showToast } from '../core/feedback';
import { blockTimeBody, closeDayBlock } from './home-actions';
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
  answers: {},
  quick: null,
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
  onAnswerInput: (id, text) =>
    update({ answers: { ...state.answers, [id]: { draft: text, sending: false } } }),
  onAnswer: (id) => void answer(id),
  onQuick: (action) => update({ quick: action ? openQuick(action) : null }),
  onQuickInput: (patch) =>
    state.quick && update({ quick: { ...state.quick, ...patch, error: '' } }),
  onQuickConfirm: () => void confirmQuick(),
};

/** Hoje no fuso da Agenda (Brasília), como AAAA-MM-DD. */
function today() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
}

function openQuick(action: HomeQuickAction) {
  return { action, day: today(), start: '', end: '', busy: false, error: '' };
}

async function answer(id: string) {
  const current = state.answers[id];
  if (!current?.draft.trim()) return;
  update({ answers: { ...state.answers, [id]: { ...current, sending: true, error: '' } } });
  try {
    const result = await apiJson<{ delivered: boolean }>(
      `/api/owner-questions/${encodeURIComponent(id)}/answer`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ answer: current.draft.trim() }),
      },
    );
    if (result.delivered) {
      const { [id]: _sent, ...rest } = state.answers;
      update({ answers: rest });
      showToast('Resposta enviada.', 'emerald');
      await loadHome(true);
      return;
    }
    update({
      answers: { ...state.answers, [id]: { ...current, sending: false, outcome: 'expired' } },
    });
  } catch (error) {
    update({
      answers: {
        ...state.answers,
        [id]: {
          ...current,
          sending: false,
          error: error instanceof Error ? error.message : 'Não consegui enviar agora.',
        },
      },
    });
  }
}

async function confirmQuick() {
  const quick = state.quick;
  if (!quick) return;
  if (quick.action === 'block_time' && (!quick.start || !quick.end || quick.end <= quick.start)) {
    update({ quick: { ...quick, error: 'Escolha um início e um término depois dele.' } });
    return;
  }
  update({ quick: { ...quick, busy: true, error: '' } });
  try {
    if (quick.action === 'pause_ai') {
      for (const channel of ['whatsapp', 'instagram'] as const) {
        await apiJson('/api/workspace/operational', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ channel, enabled: false }),
        });
      }
    } else {
      const body =
        quick.action === 'close_day'
          ? closeDayBlock(quick.day)
          : blockTimeBody(quick.day, quick.start, quick.end);
      await apiJson('/api/agenda/blocks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    }
    update({ quick: null });
    showToast(
      quick.action === 'pause_ai'
        ? 'A IA pausou.'
        : quick.action === 'close_day'
          ? 'Dia fechado.'
          : 'Horário bloqueado.',
      'emerald',
    );
    await loadHome(true);
  } catch (error) {
    update({
      quick: {
        ...quick,
        busy: false,
        error: error instanceof Error ? error.message : 'Não deu certo agora. Tente de novo.',
      },
    });
  }
}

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
