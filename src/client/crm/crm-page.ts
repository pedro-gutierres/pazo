import { dashboardMounts } from '../dashboard/mounts';
import { h } from 'preact';
import { mountScreen } from '../components';
import { openConversation } from '../core/router';
import { registerScreen } from '../core/screens';
import { currentAccess, currentUser, viewOnly } from '../core/state';
import {
  type CrmDialogState,
  CrmScreen,
  type CrmScreenActions,
  type CrmScreenState,
} from './crm-screen';
import {
  conversationCrmRoutes,
  crmRoutes,
  type CrmPipeline,
  type CrmPipelineQuery,
} from '../../crm/crm-contract';
import { callApi } from '../core/api-client';
import type { Card, Stage } from './crm-shared';
import { refreshPaymentClaims } from './payment-claims-panel';
import type { PipelineFilterValues } from './pipeline-forms';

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

const fallbackError = 'A operação não foi concluída.';

let requestSeq = 0;
let dialogSeq = 0;

const trackingEnabled = () => currentAccess.value?.modules?.tracking === true;

function screenState(): CrmScreenState {
  return {
    viewOnly: viewOnly.value,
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

function pipelineQuery(): CrmPipelineQuery {
  const { source, ...filters } = state.filters;
  const query: CrmPipelineQuery = { page: String(state.mode === 'list' ? state.page : 1) };
  for (const [key, value] of Object.entries(trackingEnabled() ? { ...filters, source } : filters)) {
    if (value) query[key as keyof PipelineFilterValues] = value;
  }
  if (state.mode === 'kanban') {
    query.view = 'kanban';
    query.stage_pages = JSON.stringify(Object.fromEntries(state.stagePages));
  }
  return query;
}

export async function loadCrmView() {
  void refreshPaymentClaims(true);
  const seq = ++requestSeq;
  state.status = 'Carregando funil…';
  draw();
  try {
    const result = await callApi(crmRoutes.pipeline, { query: pipelineQuery(), fallbackError });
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
    await callApi(conversationCrmRoutes.update, {
      params: { channel: card.channel, id: card.id },
      body: data,
      headers: key ? { 'Idempotency-Key': key } : undefined,
      fallbackError,
    });
    state.dialog = null;
    draw();
    await loadCrmView();
  },
  onSaveStages: async (revision, draft: Stage[], targets) => {
    await callApi(crmRoutes.saveStages, {
      fallbackError,
      body: {
        revision,
        stages: draft.map((stage) => ({
          ...stage,
          id: stage.id || undefined,
          is_default_initial: Boolean(stage.is_default_initial),
          is_system_booking: Boolean(stage.is_system_booking),
          is_system_qualifying: Boolean(stage.is_system_qualifying),
        })),
        target_stage_ids: Object.fromEntries(Object.entries(targets).filter(([, value]) => value)),
      },
    });
    state.dialog = null;
    draw();
    await loadCrmView();
  },
  onSaveLossReasons: async (lost_reasons) => {
    await callApi(crmRoutes.saveLostReasons, { body: { lost_reasons }, fallbackError });
    state.dialog = null;
    draw();
    await loadCrmView();
  },
};

registerScreen('crm', loadCrmView);
draw();
