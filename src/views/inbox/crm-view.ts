const secondary =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-[13px] font-medium text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

// O quadro, os filtros e os formulários do diálogo são desenhados pelo Preact (src/client/crm/).
// Os botões de gestão ficam no servidor porque as permissões do workspace os mostram ou escondem.
export const CRM_VIEW_HTML = `
<main id="viewCrm" class="hidden flex-1 overflow-y-auto">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-7xl flex-col gap-4">
    <div id="paymentClaimsRoot"></div>
    <section class="flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5" aria-label="Filtros do funil">
      <div id="crmFiltersRoot"></div>
      <div class="flex flex-wrap items-center gap-2 border-t border-pz-line pt-4">
        <div class="pz-segmented w-full max-w-[14rem]" role="group" aria-label="Modo de exibição">
          <button id="crmKanban" type="button" class="pz-segment" aria-pressed="true">Kanban</button>
          <button id="crmList" type="button" class="pz-segment" aria-pressed="false">Lista</button>
        </div>
        <span class="flex-1"></span>
        <button id="crmManageStages" data-manage-workspace type="button" class="${secondary} hidden">Gerenciar estágios</button>
        <button id="crmManageLoss" data-manage-workspace type="button" class="${secondary} hidden">Motivos de perda</button>
      </div>
    </section>
    <p id="crmStatus" role="status" class="m-0 text-[13px] text-pz-muted empty:hidden"></p>
    <div id="crmBoard"></div>
  </div>
  <dialog id="crmDialog" class="pazo-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-5" aria-labelledby="crmDialogTitle">
    <div class="mb-4 flex items-center justify-between gap-3">
      <h2 class="m-0 text-base font-semibold text-pz-ink" id="crmDialogTitle"></h2>
      <button id="crmDialogClose" type="button" class="${secondary}">Fechar</button>
    </div>
    <div id="crmDialogContent"></div>
  </dialog>
</main>`;

const primary =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const panel = 'flex flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-4 sm:p-5';

// Os passos e o histórico são desenhados pelo Preact (src/client/crm/followup-screen.tsx).
export const FOLLOWUP_VIEW_HTML = `
<main id="viewFollowup" class="hidden flex-1 overflow-y-auto">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
    <section id="followupModuleCard" class="${panel}" aria-labelledby="followupModuleHeading">
      <div class="flex items-start justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h2 id="followupModuleHeading" class="m-0 text-base font-semibold text-pz-ink">Follow-up automático</h2>
          <p class="m-0 text-sm text-pz-muted">Envie mensagens automáticas de acompanhamento no WhatsApp após um atendimento da IA. Ao desativar, envios agendados são cancelados.</p>
        </div>
        <label class="flex shrink-0 cursor-pointer items-center gap-2.5 pt-0.5">
          <span class="sr-only">Ativar Follow-up neste negócio</span>
          <input type="checkbox" id="followupModuleToggle" role="switch" class="pz-switch">
        </label>
      </div>
      <p id="followupModuleStatus" class="m-0 text-[13px] text-pz-muted" role="status" hidden></p>
    </section>
    <div id="followupWorkspaceContent" class="flex flex-col gap-4" hidden>
      <section class="${panel}" aria-labelledby="followupRulesHeading">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-col gap-1">
            <h2 id="followupRulesHeading" class="m-0 text-base font-semibold text-pz-ink">Sequência de follow-up</h2>
            <p class="m-0 text-[13px] text-pz-muted">Os envios seguem o horário de Brasília. O tempo de cada passo conta a partir da última mensagem confirmada.</p>
          </div>
          <button id="followupLoadTemplates" type="button" class="${secondary}">Carregar modelos aprovados pela Meta</button>
        </div>
        <form id="followupConfigForm" class="flex flex-col gap-3">
          <div id="followupSteps" class="flex flex-col gap-3"></div>
          <div class="flex flex-wrap items-center gap-2">
            <button id="followupAddStep" type="button" class="${secondary}">Adicionar passo</button>
            <button type="submit" class="${primary}">Salvar sequência</button>
          </div>
        </form>
        <p id="followupStatus" role="status" class="m-0 text-[13px] text-pz-muted empty:hidden"></p>
      </section>
      <section class="${panel}" aria-labelledby="followupAuditHeading">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 id="followupAuditHeading" class="m-0 text-base font-semibold text-pz-ink">Próximos envios e histórico</h2>
          <button id="followupRefresh" type="button" class="${secondary}">Atualizar histórico</button>
        </div>
        <div id="followupAudit"></div>
      </section>
    </div>
  </div>
</main>`;
