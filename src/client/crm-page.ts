import { dashboardMounts } from './dashboard/mounts';
import { h } from 'preact';
import { mountScreen } from './components';
import { openConversation } from './core/router';
import { registerScreen } from './core/screens';
import { currentUser, currentAccess } from './core/state';
import {
  type CrmDialogState,
  type CrmPipeline,
  CrmScreen,
  type CrmScreenActions,
  type CrmScreenState,
} from './crm/crm-screen';
import { type Card, type Stage, workspaceApi } from './crm/crm-shared';
import { refreshPaymentClaims } from './crm/payment-claims-panel';
import type { PipelineFilterValues } from './crm/pipeline-forms';

const state: {
  mode: 'kanban' | 'list';
  page: number;
  stagePages: Map<string, number>;
  filters: PipelineFilterValues;
  status: string;
  pipeline: CrmPipeline | null;
  dialog: CrmDialogState | null;
} = {
  mode: 'kanban',
  page: 1,
  stagePages: new Map<string, number>(),
  filters: { search: '', tag: '', source: '', from: '', to: '' },
  status: '',
  pipeline: null,
  dialog: null,
};

let requestSeq = 0;
let dialogSeq = 0;

const trackingEnabled = () => currentAccess.value?.modules?.tracking === true;

function screenState(): CrmScreenState {
  return {
    mode: state.mode,
    page: state.page,
    stagePages: new Map(state.stagePages),
    filters: { ...state.filters },
    tracking: trackingEnabled(),
    canManage: currentUser.value?.canManageWorkspace === true,
    status: state.status,
    pipeline: state.pipeline,
    dialog: state.dialog,
  };
}

function draw() {
  const root = dashboardMounts.crmRoot;
  if (root) mountScreen(root, h(CrmScreen, { state: screenState(), actions }));
}

function query(currentPage: number) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(state.filters)) {
    if (value) params.set(key, value);
  }
  if (!trackingEnabled()) params.delete('source');
  params.set('page', String(currentPage));
  if (state.mode === 'kanban') {
    params.set('view', 'kanban');
    params.set('stage_pages', JSON.stringify(Object.fromEntries(state.stagePages)));
  }
  return '/api/workspace/crm/pipeline?' + params;
}

export async function loadCrmView() {
  void refreshPaymentClaims(true);
  const seq = ++requestSeq;
  state.status = 'Carregando funil…';
  draw();
  try {
    const result = await workspaceApi<CrmPipeline>(query(state.mode === 'list' ? state.page : 1));
    if (seq !== requestSeq) return;
    state.pipeline = result;
    if (state.filters.tag && !result.tags.some((item) => item.id === state.filters.tag)) {
      state.filters.tag = '';
    }
    state.status = '';
    draw();
  } catch (error) {
    if (seq === requestSeq) {
      state.status = error instanceof Error ? error.message : 'Não foi possível carregar o funil.';
      draw();
    }
  }
}

const actions: CrmScreenActions = {
  onMode: (mode) => {
    state.mode = mode;
    void loadCrmView();
  },
  onFilterChange: (patch) => {
    state.filters = { ...state.filters, ...patch };
    draw();
  },
  onFilterSubmit: () => {
    state.page = 1;
    state.stagePages = new Map();
    void loadCrmView();
  },
  onEdit: (card: Card, target?: string) => {
    if (!state.pipeline) return;
    state.dialog = {
      seq: ++dialogSeq,
      kind: 'opportunity',
      title: card.contact_name || card.external_contact_id || 'Oportunidade',
      card,
      destination: target,
    };
    draw();
  },
  onOpenChat: (card) => {
    if (card.channel === 'whatsapp' || card.channel === 'instagram')
      void openConversation(card.id!, card.channel);
  },
  onPage: (next) => {
    state.page = next;
    void loadCrmView();
  },
  onStagePage: (stageId, next) => {
    state.stagePages.set(stageId, next);
    void loadCrmView();
  },
  onManageStages: () => {
    if (!state.pipeline) return;
    state.dialog = {
      seq: ++dialogSeq,
      kind: 'stages',
      title: 'Gerenciar estágios',
      stages: state.pipeline.stages,
      revision: state.pipeline.revision,
    };
    draw();
  },
  onManageLoss: () => {
    if (!state.pipeline) return;
    state.dialog = {
      seq: ++dialogSeq,
      kind: 'loss',
      title: 'Motivos de perda',
      reasons: state.pipeline.lost_reasons,
    };
    draw();
  },
  onCloseDialog: () => {
    state.dialog = null;
    draw();
  },
  onSaveOpportunity: async (card, data, key) => {
    await workspaceApi(
      '/api/channels/' +
        encodeURIComponent(card.channel!) +
        '/conversations/' +
        encodeURIComponent(card.id!) +
        '/crm',
      'PATCH',
      data,
      key,
    );
    state.dialog = null;
    draw();
    await loadCrmView();
  },
  onSaveStages: async (revision, draft: Stage[], targets) => {
    await workspaceApi('/api/workspace/crm/stages', 'PUT', {
      revision,
      stages: draft.map((stage) => ({
        ...stage,
        id: stage.id || undefined,
        is_default_initial: Boolean(stage.is_default_initial),
        is_system_booking: Boolean(stage.is_system_booking),
        is_system_qualifying: Boolean(stage.is_system_qualifying),
      })),
      target_stage_ids: Object.fromEntries(Object.entries(targets).filter(([, value]) => value)),
    });
    state.dialog = null;
    draw();
    await loadCrmView();
  },
  onSaveLossReasons: async (lost_reasons) => {
    await workspaceApi('/api/workspace/crm/lost-reasons', 'PUT', { lost_reasons });
    state.dialog = null;
    draw();
    await loadCrmView();
  },
};

registerScreen('crm', loadCrmView);
draw();
