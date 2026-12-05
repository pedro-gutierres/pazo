import { useLayoutEffect, useRef } from 'preact/hooks';
import { Button, cx } from '../components';
import type { Card, Stage } from './crm-shared';
import { OpportunityForm } from './opportunity-form';
import { PipelineBoard, type PipelineTotals } from './pipeline-board';
import {
  LossReasons,
  PipelineFilters,
  type PipelineFilterValues,
  StageManager,
} from './pipeline-forms';

export type CrmPipeline = {
  stages: Stage[];
  revision: string;
  lost_reasons: string[];
  cards: Card[];
  tags: { id: string; name: string }[];
  totals: PipelineTotals;
  page_size: number;
};

export type CrmDialogState =
  | { seq: number; kind: 'opportunity'; title: string; card: Card; destination?: string }
  | { seq: number; kind: 'stages'; title: string; stages: Stage[]; revision: string }
  | { seq: number; kind: 'loss'; title: string; reasons: string[] };

export type CrmScreenState = {
  mode: 'kanban' | 'list';
  page: number;
  stagePages: Map<string, number>;
  filters: PipelineFilterValues;
  tracking: boolean;
  canManage: boolean;
  status: string;
  pipeline: CrmPipeline | null;
  dialog: CrmDialogState | null;
};

export type CrmScreenActions = {
  onMode: (mode: 'kanban' | 'list') => void;
  onFilterChange: (patch: Partial<PipelineFilterValues>) => void;
  onFilterSubmit: () => void;
  onEdit: (card: Card, target?: string) => void;
  onOpenChat: (card: Card) => void;
  onPage: (page: number) => void;
  onStagePage: (stageId: string, page: number) => void;
  onManageStages: () => void;
  onManageLoss: () => void;
  onCloseDialog: () => void;
  onSaveOpportunity: (card: Card, data: object, key?: string) => Promise<void>;
  onSaveStages: (
    revision: string,
    draft: Stage[],
    targets: Record<string, string>,
  ) => Promise<void>;
  onSaveLossReasons: (reasons: string[]) => Promise<void>;
};

const secondaryButton = 'min-h-9 px-3 text-[13px]';

/** Tela do Funil: filtros, troca Kanban/Lista, quadro e janela modal de edição e gestão. */
export function CrmScreen({
  state,
  actions,
}: {
  state: CrmScreenState;
  actions: CrmScreenActions;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const open = state.dialog !== null;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <>
      <section
        class="flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5"
        aria-label="Filtros do funil"
      >
        <div id="crmFiltersRoot">
          <PipelineFilters
            tags={state.pipeline?.tags ?? []}
            values={state.filters}
            tracking={state.tracking}
            onChange={actions.onFilterChange}
            onSubmit={actions.onFilterSubmit}
          />
        </div>
        <div class="flex flex-wrap items-center gap-2 border-t border-pz-line pt-4">
          <fieldset
            class="pz-segmented m-0 w-full max-w-[14rem] border-0"
            aria-label="Modo de exibição"
          >
            <button
              id="crmKanban"
              type="button"
              class="pz-segment"
              aria-pressed={state.mode === 'kanban' ? 'true' : 'false'}
              onClick={() => actions.onMode('kanban')}
            >
              Kanban
            </button>
            <button
              id="crmList"
              type="button"
              class="pz-segment"
              aria-pressed={state.mode === 'list' ? 'true' : 'false'}
              onClick={() => actions.onMode('list')}
            >
              Lista
            </button>
          </fieldset>
          <span class="flex-1" />
          <Button
            id="crmManageStages"
            data-manage-workspace
            class={cx(secondaryButton, !state.canManage && 'hidden')}
            onClick={actions.onManageStages}
          >
            Gerenciar estágios
          </Button>
          <Button
            id="crmManageLoss"
            data-manage-workspace
            class={cx(secondaryButton, !state.canManage && 'hidden')}
            onClick={actions.onManageLoss}
          >
            Motivos de perda
          </Button>
        </div>
      </section>
      <p id="crmStatus" role="status" class="m-0 text-[13px] text-pz-muted empty:hidden">
        {state.status}
      </p>
      <div id="crmBoard">
        {state.pipeline && (
          <PipelineBoard
            state={{
              mode: state.mode,
              stages: state.pipeline.stages,
              cards: state.pipeline.cards,
              totals: state.pipeline.totals,
              pageSize: state.pipeline.page_size,
              page: state.page,
              stagePages: state.stagePages,
            }}
            actions={{
              onEdit: actions.onEdit,
              onOpenChat: actions.onOpenChat,
              onPage: actions.onPage,
              onStagePage: actions.onStagePage,
            }}
          />
        )}
      </div>
      <dialog
        ref={dialogRef}
        id="crmDialog"
        class="pz-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-5"
        aria-labelledby="crmDialogTitle"
        onClose={() => {
          if (open) actions.onCloseDialog();
        }}
      >
        <div class="mb-4 flex items-center justify-between gap-3">
          <h2 class="m-0 text-base font-semibold text-pz-ink" id="crmDialogTitle">
            {state.dialog?.title ?? ''}
          </h2>
          <Button id="crmDialogClose" class={secondaryButton} onClick={actions.onCloseDialog}>
            Fechar
          </Button>
        </div>
        <div id="crmDialogContent">
          {state.dialog && state.pipeline && (
            <div key={state.dialog.seq}>
              {state.dialog.kind === 'opportunity' &&
                (() => {
                  const opportunityDialog = state.dialog;
                  return (
                    <OpportunityForm
                      card={opportunityDialog.card}
                      stages={state.pipeline.stages}
                      reasons={state.pipeline.lost_reasons}
                      destination={opportunityDialog.destination}
                      onSave={(data, key) =>
                        actions.onSaveOpportunity(opportunityDialog.card, data, key)
                      }
                    />
                  );
                })()}
              {state.dialog.kind === 'stages' &&
                (() => {
                  const stagesDialog = state.dialog;
                  return (
                    <StageManager
                      stages={stagesDialog.stages}
                      onSave={(draft, targets) =>
                        actions.onSaveStages(stagesDialog.revision, draft, targets)
                      }
                    />
                  );
                })()}
              {state.dialog.kind === 'loss' && (
                <LossReasons reasons={state.dialog.reasons} onSave={actions.onSaveLossReasons} />
              )}
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
