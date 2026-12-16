import { h } from 'preact';
import { effect } from '@preact/signals';
import { attendanceActivationRoutes } from '../../attendance/profiles/activation-contract';
import {
  workspaceHomeRoute,
  type HomeQuickAction,
} from '../../app/workspace/workspace-home-contract';
import { callApi } from '../core/api-client';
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
  onOpen: (tab, target) =>
    selectNavigationTab(
      tab,
      target
        ? {
            ...(target.itemId ? { itemId: target.itemId } : {}),
            ...(target.section ? { section: target.section } : {}),
            ...(target.field ? { focus: target.field } : {}),
            ...(target.createCatalogItem ? { createCatalogItem: true } : {}),
            ...(target.prefillOffer ? { prefillOffer: target.prefillOffer } : {}),
            returnTo: 'inicio',
          }
        : undefined,
    ),
  onRebuild: () => openBusinessRebuild(dashboardContext.workspaceSlug ?? ''),
  onGrow: (presetId) => void grow(presetId),
  onRetry: () => void loadHome(),
  onAnswerInput: (id, text) =>
    update({ answers: { ...state.answers, [id]: { draft: text, sending: false } } }),
  onAnswer: (id) => void answer(id),
  onQuick: (action) => void openQuick(action),
  onQuickInput: (patch) =>
    state.quick && update({ quick: { ...state.quick, ...patch, error: '' } }),
  onQuickConfirm: () => void confirmQuick(),
  onQuickPauseOne: (channelAccountId) => void pauseSingleConnection(channelAccountId),
};

/** Hoje no fuso da Agenda (Brasília), como AAAA-MM-DD. */
function today() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
}

async function openQuick(action: HomeQuickAction | null) {
  if (!action) {
    update({ quick: null });
    return;
  }
  const quick = {
    action,
    day: today(),
    start: '',
    end: '',
    busy: action === 'pause_ai',
    error: '',
  };
  update({ quick });
  if (action !== 'pause_ai') return;
  const workspaceSlug = dashboardContext.workspaceSlug ?? '';
  const current = () =>
    state.quick === quick && workspaceSlug === (dashboardContext.workspaceSlug ?? '');
  try {
    const { connections } = await apiJson<{
      connections: {
        id: number;
        label?: string;
        connectionVersion: number;
        aiVersion: number;
        aiEnabled: boolean;
        status: string;
      }[];
    }>('/api/connections', { workspaceSlug });
    if (!current()) return;
    const targets = connections
      .filter((c) => c.status === 'connected' && c.aiEnabled)
      .map((c) => ({
        channelAccountId: c.id,
        label: c.label,
        expectedConnectionVersion: c.connectionVersion,
        expectedAiVersion: c.aiVersion,
      }));
    if (!targets.length) throw new Error('A IA já está pausada.');
    const impactTargets = targets.map(
      ({ channelAccountId, expectedConnectionVersion, expectedAiVersion }) => ({
        channelAccountId,
        expectedConnectionVersion,
        expectedAiVersion,
      }),
    );
    const preview = await apiJson<{ impactId: string; affectedAccounts: { label: string }[] }>(
      '/api/attendance/impact',
      {
        workspaceSlug,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'pause_all', targets: impactTargets }),
      },
    );
    if (current())
      update({
        quick: {
          ...quick,
          busy: false,
          pause: {
            workspaceSlug,
            targets,
            impactId: preview.impactId,
            labels: preview.affectedAccounts.map((a) => a.label),
          },
        },
      });
  } catch (error) {
    if (current())
      update({
        quick: {
          ...quick,
          busy: false,
          error: error instanceof Error ? error.message : 'Confira as conexões e tente novamente.',
        },
      });
  }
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

async function pauseSingleConnection(channelAccountId: number) {
  const quick = state.quick;
  if (!quick?.pause || quick.busy) return;
  const target = quick.pause.targets.find((item) => item.channelAccountId === channelAccountId);
  if (!target) return;
  update({ quick: { ...quick, busy: true, error: '' } });
  try {
    await callApi(attendanceActivationRoutes.toggle, {
      workspaceSlug: quick.pause.workspaceSlug,
      body: {
        channelAccountId: target.channelAccountId,
        enabled: false,
        expectedConnectionVersion: target.expectedConnectionVersion,
        expectedAiVersion: target.expectedAiVersion,
      },
    });
    update({ quick: null });
    showToast('Conexão pausada.', 'emerald');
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

async function confirmQuick() {
  const quick = state.quick;
  if (!quick || quick.busy || (quick.action === 'pause_ai' && !quick.pause)) return;
  if (quick.action === 'block_time' && (!quick.start || !quick.end || quick.end <= quick.start)) {
    update({ quick: { ...quick, error: 'Escolha um início e um término depois dele.' } });
    return;
  }
  update({ quick: { ...quick, busy: true, error: '' } });
  try {
    if (quick.action === 'pause_ai') {
      const { workspaceSlug, targets, impactId } = quick.pause!;
      if (workspaceSlug !== (dashboardContext.workspaceSlug ?? ''))
        throw new Error('Reabra o negócio para conferir as conexões.');
      const pauseTargets = targets.map(
        ({ channelAccountId, expectedConnectionVersion, expectedAiVersion }) => ({
          channelAccountId,
          expectedConnectionVersion,
          expectedAiVersion,
        }),
      );
      await apiJson('/api/attendance/pause-all', {
        workspaceSlug,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ targets: pauseTargets, impactId }),
      });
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
    const home = await callApi(workspaceHomeRoute, { signal: controller.signal });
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
