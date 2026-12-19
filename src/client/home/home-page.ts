import { effect } from '@preact/signals';
import { h } from 'preact';
import { type HomeNeed, workspaceHomeRoute } from '../../app/workspace/workspace-home-contract';
import { ownerQuestionRoutes } from '../../attendance/owner/owner-questions-contract';
import { growToProducts } from '../business/business-growth';
import { instagramSettingsState, loadInstagramStatus } from '../channels/instagram-connect';
import { loadBusinessSettingsView, whatsappSettingsState } from '../channels/whatsapp-connect';
import { mountScreen } from '../components';
import { callApi } from '../core/api-client';
import { showToast } from '../core/feedback';
import { openConversation, selectNavigationTab } from '../core/router';
import { registerScreen } from '../core/screens';
import { viewOnly } from '../core/state';
import { dashboardMounts } from '../dashboard/mounts';
import { calledPeople, rememberCalled } from './home-called';
import { HomeScreen, type HomeScreenActions, type HomeScreenState } from './home-screen';
import { connectSetup, resetSetup, setupActions, setupState } from './setup-flow';

// Início do negócio: o estado mora aqui, a tela (home-screen.tsx) só desenha.
const state: Omit<HomeScreenState, 'viewOnly' | 'setup'> = {
  home: null,
  loading: false,
  error: '',
  growing: false,
  showAll: false,
  answer: null,
  called: [],
  allPeople: false,
};
let request: AbortController | null = null;

const actions: HomeScreenActions = {
  ...setupActions,
  onNeed: (need) => openNeed(need),
  onOpenConversation: (need) => {
    update({ answer: null });
    openCase(need);
  },
  onShowAll: () => update({ showAll: true }),
  // Fica na tela até o Início abrir de novo, para o dono não perder de vista quem acabou de chamar.
  onCall: (person) => rememberCalled(person.id),
  onOpenPerson: (person) =>
    person.conversation && openConversation(person.conversation.id, person.conversation.channel),
  onShowPeople: () => update({ allPeople: true }),
  onAnswerInput: (draft) =>
    state.answer && update({ answer: { ...state.answer, draft, error: '' } }),
  onAnswer: () => void answer(),
  onAnswerClose: () => update({ answer: null }),
  onRetry: () => void loadHome(),
};

function openNeed(need: HomeNeed) {
  if (need.questionId)
    update({ answer: { need, draft: '', sending: false, error: '', expired: false } });
  else if (need.id === 'grow_products') void grow();
  else openCase(need);
}

/** Com um caso só, a conversa ou o orçamento dele; com vários, a tela onde eles estão. */
function openCase(need: HomeNeed) {
  if (need.conversation) return openConversation(need.conversation.id, need.conversation.channel);
  return selectNavigationTab(need.tab, {
    ...(need.itemId ? { itemId: need.itemId } : {}),
    // O Mercado Pago fica em Recebimentos, junto da chave Pix.
    ...(need.id === 'online_payments' ? { focus: 'receiptsPixKey' } : {}),
  });
}

async function answer() {
  const current = state.answer;
  const id = current?.need.questionId;
  if (!current || !id || current.sending || !current.draft.trim()) return;
  const sending = { ...current, sending: true, error: '' };
  update({ answer: sending });
  // A janela pode ter sido fechada ou trocada enquanto a resposta ia.
  const settle = (next: typeof current | null) => {
    if (state.answer?.need.questionId === id) update({ answer: next });
  };
  try {
    const result = await callApi(ownerQuestionRoutes.answer, {
      params: { id },
      body: { answer: current.draft.trim() },
    });
    if (result.delivered) {
      settle(null);
      showToast('Resposta enviada.', 'emerald');
    } else settle({ ...current, sending: false, expired: true });
    await loadHome(true);
  } catch (error) {
    settle({
      ...current,
      sending: false,
      error: error instanceof Error ? error.message : 'Não consegui enviar agora.',
    });
  }
}

function draw() {
  const root = dashboardMounts.homeRoot;
  if (root)
    mountScreen(
      root,
      h(HomeScreen, {
        state: { ...state, viewOnly: viewOnly.value, setup: setupState(state.home) },
        actions,
      }),
    );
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
    if (!controller.signal.aborted) update({ home, loading: false, error: '' });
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

async function grow() {
  update({ growing: true });
  const grown = await growToProducts();
  update({ growing: false, ...(grown ? { home: null } : {}) });
}

/** O que os botões de conectar precisam saber e o resultado de quem volta do login da Meta. */
async function loadSetupChannels() {
  const returned = new URL(window.location.href).searchParams.has('instagram_connection');
  await Promise.all([loadBusinessSettingsView(), loadInstagramStatus()]);
  const { notice, connected } = instagramSettingsState.value;
  if (returned && notice) showToast(notice, connected ? 'emerald' : 'amber');
}

if (dashboardMounts.homeRoot) {
  connectSetup(draw, (home) => {
    // Uma leitura em andamento é de antes desta resposta.
    request?.abort();
    request = null;
    update({ home });
  });
  registerScreen('inicio', async (options) => {
    update({ showAll: false, allPeople: false, called: calledPeople() });
    const background = options === true;
    await loadHome(background);
    if (!state.home?.setup || background) return;
    resetSetup();
    draw();
    await loadSetupChannels();
  });
  effect(() => {
    void viewOnly.value;
    void whatsappSettingsState.value;
    void instagramSettingsState.value;
    draw();
  });
  // O WhatsApp conecta numa janela da Meta, sem sair daqui: o passo muda assim que ela fecha.
  effect(() => {
    if (whatsappSettingsState.value.connected && state.home?.setup?.channels.whatsapp === null)
      void loadHome(true);
  });
  // Também mantém certos o traço de agora e o tempo de espera.
  setInterval(() => {
    if (!document.hidden && document.body.dataset.view === 'inicio') void loadHome(true);
  }, 30_000);
}
