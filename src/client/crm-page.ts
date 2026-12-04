import { h, type VNode } from 'preact';
import { refreshPaymentClaims } from './crm/payment-claims-panel';
import { openConversation } from './core/router';
import { mountScreen } from './components';
import { workspaceApi, type Card, type Stage } from './crm/crm-shared';
import { OpportunityForm } from './crm/opportunity-form';
import { PipelineBoard, type PipelineTotals } from './crm/pipeline-board';
import { LossReasons, PipelineFilters, StageManager } from './crm/pipeline-forms';

type Pipeline = {
  stages: Stage[];
  revision: string;
  lost_reasons: string[];
  cards: Card[];
  tags: { id: string; name: string }[];
  totals: PipelineTotals;
  page_size: number;
};
const filtersRoot = document.getElementById('crmFiltersRoot');
const board = document.getElementById('crmBoard');
const status = document.getElementById('crmStatus');
const dialog = document.getElementById('crmDialog') as HTMLDialogElement | null;
let mode: 'kanban' | 'list' = 'kanban';
let page = 1;
let stagePages = new Map<string, number>();
let current: Pipeline | undefined;
let requestSeq = 0;
let dialogSeq = 0;

const filters = () => document.getElementById('crmFilters') as HTMLFormElement | null;
const tracking = () => window.currentAccess?.modules?.tracking === true;

function openDialog(title: string, content: VNode) {
  const body = document.getElementById('crmDialogContent');
  if (!dialog || !body) return;
  document.getElementById('crmDialogTitle')!.textContent = title;
  // A chave nova recomeça o formulário a cada abertura.
  mountScreen(body, h('div', { key: ++dialogSeq }, content));
  if (!dialog.open) dialog.showModal();
}

function edit(card: Card, target?: string) {
  if (!current) return;
  openDialog(
    card.contact_name || card.external_contact_id || 'Oportunidade',
    h(OpportunityForm, {
      card,
      stages: current.stages,
      reasons: current.lost_reasons,
      destination: target,
      onSave: async (data, key) => {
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
        dialog?.close();
        await reload();
      },
    }),
  );
}

function drawFilters() {
  if (!filtersRoot) return;
  const tag = (filters()?.elements.namedItem('tag') as HTMLSelectElement | null)?.value ?? '';
  mountScreen(
    filtersRoot,
    h(PipelineFilters, {
      tags: current?.tags ?? [],
      tag,
      tracking: tracking(),
      onSubmit: () => {
        page = 1;
        stagePages = new Map();
        void reload();
      },
    }),
  );
}

function drawBoard() {
  if (!board || !current) return;
  mountScreen(
    board,
    h(PipelineBoard, {
      state: {
        mode,
        stages: current.stages,
        cards: current.cards,
        totals: current.totals,
        pageSize: current.page_size,
        page,
        stagePages,
      },
      actions: {
        onEdit: edit,
        onOpenChat: (card) => {
          if (card.channel === 'whatsapp' || card.channel === 'instagram')
            void openConversation(card.id!, card.channel);
        },
        onPage: (next) => {
          page = next;
          void reload();
        },
        onStagePage: (stageId, next) => {
          stagePages.set(stageId, next);
          void reload();
        },
      },
    }),
  );
}

function query(currentPage: number) {
  const params = new URLSearchParams();
  const form = filters();
  if (form)
    for (const [key, value] of new FormData(form))
      if (typeof value === 'string' && value) params.set(key, value);
  if (!tracking()) params.delete('source');
  params.set('page', String(currentPage));
  if (mode === 'kanban') {
    params.set('view', 'kanban');
    params.set('stage_pages', JSON.stringify(Object.fromEntries(stagePages)));
  }
  return '/api/workspace/crm/pipeline?' + params;
}

async function reload() {
  if (!board || !status) return;
  void refreshPaymentClaims(true);
  const seq = ++requestSeq;
  status.textContent = 'Carregando funil…';
  try {
    const result = await workspaceApi<Pipeline>(query(mode === 'list' ? page : 1));
    if (seq !== requestSeq) return;
    current = result;
    for (const [id, active] of [
      ['crmKanban', mode === 'kanban'],
      ['crmList', mode === 'list'],
    ] as const)
      document.getElementById(id)!.setAttribute('aria-pressed', String(active));
    drawFilters();
    drawBoard();
    status.textContent = '';
  } catch (error) {
    if (seq === requestSeq)
      status.textContent =
        error instanceof Error ? error.message : 'Não foi possível carregar o funil.';
  }
}

function manageStages() {
  if (!current) return;
  const existing = current;
  openDialog(
    'Gerenciar estágios',
    h(StageManager, {
      stages: existing.stages,
      onSave: async (draft, targets) => {
        await workspaceApi('/api/workspace/crm/stages', 'PUT', {
          revision: existing.revision,
          stages: draft.map((stage) => ({
            ...stage,
            id: stage.id || undefined,
            is_default_initial: Boolean(stage.is_default_initial),
            is_system_booking: Boolean(stage.is_system_booking),
            is_system_qualifying: Boolean(stage.is_system_qualifying),
          })),
          target_stage_ids: Object.fromEntries(
            Object.entries(targets).filter(([, value]) => value),
          ),
        });
        dialog?.close();
        await reload();
      },
    }),
  );
}

function manageLoss() {
  if (!current) return;
  openDialog(
    'Motivos de perda',
    h(LossReasons, {
      reasons: current.lost_reasons,
      onSave: async (lost_reasons) => {
        await workspaceApi('/api/workspace/crm/lost-reasons', 'PUT', { lost_reasons });
        dialog?.close();
        await reload();
      },
    }),
  );
}

drawFilters();
document.getElementById('crmKanban')?.addEventListener('click', () => {
  mode = 'kanban';
  void reload();
});
document.getElementById('crmList')?.addEventListener('click', () => {
  mode = 'list';
  void reload();
});
document.getElementById('crmManageStages')?.addEventListener('click', manageStages);
document.getElementById('crmManageLoss')?.addEventListener('click', manageLoss);
document.getElementById('crmDialogClose')?.addEventListener('click', () => dialog?.close());
Object.assign(window, { loadCrmView: reload });
