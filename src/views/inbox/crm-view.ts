export const CRM_VIEW_HTML = `
<main id="viewCrm" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="mx-auto max-w-7xl space-y-4">
    <section class="pazo-card space-y-4" aria-label="Filtros do funil">
      <form id="crmFilters" class="crm-filters">
        <label class="pazo-field">Buscar<input name="search" type="search" maxlength="120" placeholder="Nome ou telefone"></label>
        <label class="pazo-field">Tag<select name="tag"><option value="">Todas</option></select></label>
        <label class="pazo-field" id="crmSourceFilter">Origem<select name="source"><option value="">Todas</option><option value="meta_ctwa">Anúncio no WhatsApp</option><option value="meta_instagram">Anúncio no Instagram</option><option value="text_rule">Regra de texto</option><option value="organic">Orgânica</option><option value="unattributed">Sem atribuição</option></select></label>
        <label class="pazo-field">Entrada a partir de<input name="from" type="date"></label>
        <label class="pazo-field">Entrada até<input name="to" type="date"></label>
        <button class="pazo-primary" type="submit">Filtrar</button>
      </form>
      <div class="flex flex-wrap items-center gap-2">
        <button id="crmKanban" type="button" class="pazo-secondary" aria-pressed="true">Kanban</button>
        <button id="crmList" type="button" class="pazo-secondary" aria-pressed="false">Lista</button>
        <button id="crmManageStages" data-manage-workspace type="button" class="pazo-secondary hidden">Gerenciar estágios</button>
        <button id="crmManageLoss" data-manage-workspace type="button" class="pazo-secondary hidden">Motivos de perda</button>
      </div>
    </section>
    <p id="crmStatus" role="status" class="pazo-field-hint"></p>
    <div id="crmBoard"></div>
    <div id="crmPaging" class="flex flex-wrap items-center gap-2"></div>
  </div>
  <dialog id="crmDialog" class="pazo-tracking-dialog pazo-card" aria-labelledby="crmDialogTitle">
    <div class="flex items-center justify-between gap-2 mb-3"><h2 class="font-bold" id="crmDialogTitle"></h2><button id="crmDialogClose" type="button" class="pazo-secondary">Fechar</button></div>
    <div id="crmDialogContent"></div>
  </dialog>
</main>`;

export const FOLLOWUP_VIEW_HTML = `
<main id="viewFollowup" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="mx-auto max-w-5xl space-y-5">
    <section id="followupModuleCard" class="pazo-card space-y-3 text-xs" aria-labelledby="followupModuleHeading">
      <h2 id="followupModuleHeading" class="font-bold text-sm text-pazo-text m-0">Follow-up automático</h2>
      <p class="pazo-field-hint">Envie mensagens automáticas de acompanhamento no WhatsApp após um atendimento da IA. Ao desativar, envios agendados são cancelados.</p>
      <label class="pazo-checkbox-line cursor-pointer text-pazo-text"><input type="checkbox" id="followupModuleToggle" role="switch"><span>Ativar Follow-up neste workspace</span></label>
      <p id="followupModuleStatus" class="pazo-field-hint" role="status" hidden></p>
    </section>
    <div id="followupWorkspaceContent" class="space-y-5" hidden>
      <section class="pazo-card space-y-4" aria-labelledby="followupRulesHeading">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 id="followupRulesHeading" class="font-bold">Sequência de follow-up</h2>
          <button id="followupLoadTemplates" type="button" class="pazo-secondary">Carregar modelos aprovados pela Meta</button>
        </div>
        <p class="pazo-field-hint">Os envios seguem o horário de Brasília. O tempo de cada passo conta a partir da última mensagem confirmada.</p>
        <form id="followupConfigForm" class="space-y-3">
          <div id="followupSteps" class="space-y-3"></div>
          <div class="flex flex-wrap gap-2">
            <button id="followupAddStep" type="button" class="pazo-secondary">Adicionar passo</button>
            <button type="submit" class="pazo-primary">Salvar sequência</button>
          </div>
        </form>
        <p id="followupStatus" role="status" class="pazo-field-hint"></p>
      </section>
      <section class="pazo-card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-bold">Próximos envios e histórico</h2><button id="followupRefresh" type="button" class="pazo-secondary">Atualizar histórico</button>
        </div>
        <div id="followupAudit"></div>
      </section>
    </div>
  </div>
</main>`;
