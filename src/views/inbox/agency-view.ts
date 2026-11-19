export const AGENCY_VIEW_HTML = `
<main id="viewAgency" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-agency">
    <div class="pazo-agency-toolbar">
      <h2 id="agencyScopeHeading">Todos os negócios</h2>
      <a id="agencyAllWorkspaces" class="pazo-secondary" hidden>Todos os negócios</a>
    </div>
    <p id="agencyStatus" role="status" class="pazo-field-hint"></p>
    <section id="agencyAlertPanel" class="pazo-card" aria-labelledby="agencyAlertHeading" hidden>
      <h2 id="agencyAlertHeading">Alertas operacionais</h2>
      <ul id="agencyAlerts" class="pazo-agency-list"></ul>
    </section>
    <section class="pazo-card" aria-labelledby="agencyResultsHeading">
      <div class="pazo-agency-toolbar">
        <h2 id="agencyResultsHeading">Resultados</h2>
        <label class="pazo-field">Período<select id="agencyPeriod"><option value="today">Hoje</option><option value="7d">Últimos 7 dias</option><option value="30d" selected>Últimos 30 dias</option><option value="this_month">Este mês</option><option value="last_month">Mês anterior</option></select></label>
      </div>
      <div id="agencyMetrics" class="pazo-agency-metrics"></div>
    </section>
    <section id="agencyPoolPanel" class="pazo-card" aria-labelledby="agencyPoolHeading" hidden>
      <h2 id="agencyPoolHeading">Cota de respostas da conta</h2>
      <div id="agencyPool"></div>
    </section>
    <section id="agencyWorkspaceDetails" class="pazo-card" hidden aria-labelledby="agencyWorkspaceDetailsHeading">
      <h2 id="agencyWorkspaceDetailsHeading">Operação do negócio</h2>
      <div id="agencyWorkspaceOperation"></div>
    </section>
    <section id="agencyClientsPanel" class="pazo-card" aria-labelledby="agencyClientsHeading">
      <div class="pazo-agency-toolbar">
        <h2 id="agencyClientsHeading">Negócios</h2>
        <label class="pazo-field">Buscar<input id="agencySearch" type="search" placeholder="Nome do negócio"></label>
        <label class="pazo-field">Status<select id="agencyFilter"><option value="">Todos</option><option value="alerts">Com alerta</option><option value="connected">Conectados</option><option value="paused">IA pausada</option></select></label>
      </div>
      <div class="pazo-agency-table">
        <table><thead><tr><th scope="col">Negócio</th><th scope="col">Canais</th><th scope="col">Leads</th><th scope="col">Agendamentos</th><th scope="col">Vendas</th><th scope="col">Sub-cota</th><th scope="col">Ações</th></tr></thead><tbody id="agencyRows"></tbody></table>
      </div>
    </section>
    <section id="agencyBrandPanel" class="pazo-card" aria-labelledby="agencyBrandHeading" hidden>
      <h2 id="agencyBrandHeading">Marca da agência</h2>
      <form id="agencyBrandForm" class="pazo-agency-form">
        <label class="pazo-field">Nome público<input name="agency_name" maxlength="100"></label>
        <label class="pazo-field">Cor de destaque<input name="accent_color" placeholder="#4F46E5" pattern="#[0-9A-Fa-f]{6}" maxlength="7"></label>
        <button class="pazo-primary" type="submit">Salvar marca</button>
      </form>
      <form id="agencyLogoForm" class="pazo-agency-form">
        <img id="agencyLogoPreview" class="pazo-agency-logo" alt="Prévia do logo da agência" hidden>
        <label class="pazo-field">Logo <span class="pazo-field-hint">PNG, JPEG ou WebP, até 512 KB</span><input name="logo" type="file" accept="image/png,image/jpeg,image/webp" required></label>
        <button class="pazo-secondary" type="submit">Enviar logo</button>
        <button id="agencyRemoveLogo" class="pazo-text-button" type="button" hidden>Remover logo</button>
      </form>
      <p id="agencyBrandStatus" role="status" class="pazo-field-hint"></p>
    </section>
  </div>
  <dialog id="agencyQuotaDialog" class="pazo-tracking-dialog pazo-card" aria-labelledby="agencyQuotaTitle">
    <form id="agencyQuotaForm" class="space-y-4">
      <h2 id="agencyQuotaTitle">Sub-cota de respostas</h2>
      <p id="agencyQuotaWorkspace" class="pazo-field-hint"></p>
      <label class="pazo-field">Teto mensal de respostas<input name="limit" type="number" min="0" step="1" placeholder="Sem teto"></label>
      <p class="pazo-field-hint">Deixe em branco para usar o pool da conta sem teto individual. Use zero para bloquear novas respostas da IA.</p>
      <p id="agencyQuotaStatus" role="status" class="pazo-field-hint"></p>
      <div class="pazo-agency-actions"><button class="pazo-secondary" id="agencyQuotaCancel" type="button">Cancelar</button><button class="pazo-primary" type="submit">Salvar teto</button></div>
    </form>
  </dialog>
</main>`;

export const REPORTS_VIEW_HTML = `
<main id="viewReports" class="hidden flex-1 overflow-y-auto p-4 lg:p-8">
  <div class="pazo-agency pazo-agency-reports">
    <section class="pazo-card" aria-labelledby="workspaceReportHeading">
      <h2 id="workspaceReportHeading">Gerar relatório compartilhável</h2>
      <form id="workspaceReportForm" class="space-y-4">
        <div class="pazo-agency-form">
          <label class="pazo-field">Tipo de período<select name="period_type"><option value="fixed_month">Mês fixo</option><option value="rolling_30d">Últimos 30 dias móveis</option><option value="custom">Personalizado</option></select></label>
          <label class="pazo-field" data-report-period="fixed_month">Mês<input name="month" type="month" required></label>
          <label class="pazo-field" data-report-period="custom" hidden>De<input name="start" type="date" disabled></label>
          <label class="pazo-field" data-report-period="custom" hidden>Até<input name="end" type="date" disabled></label>
          <label class="pazo-field">Expira em (opcional)<input name="expires_on" type="date"></label>
        </div>
        <fieldset><legend>Incluir no relatório</legend>
          <div class="pazo-agency-actions">
            <label><input type="checkbox" name="revenue" checked> Vendas e receita</label>
            <label data-report-module="agenda"><input type="checkbox" name="agenda" checked> Agendamentos</label>
            <label data-report-module="tracking"><input type="checkbox" name="campaigns" checked> Campanhas</label>
            <label data-report-module="crm"><input type="checkbox" name="funnel" checked> Funil</label>
            <label><input type="checkbox" name="branding" checked> Marca da agência</label>
          </div>
        </fieldset>
        <p class="pazo-field-hint">Qualquer pessoa com o link pode ver os resultados agregados enquanto ele estiver ativo.</p>
        <div class="pazo-agency-actions"><button id="workspaceReportPreview" type="button" class="pazo-secondary">Pré-visualizar</button><button type="submit" class="pazo-primary">Gerar link</button></div>
      </form>
      <p id="workspaceReportStatus" role="status" class="pazo-field-hint"></p>
    </section>
    <section class="pazo-card" aria-labelledby="workspaceReportLinksHeading">
      <h2 id="workspaceReportLinksHeading">Links gerados</h2>
      <ul id="workspaceReportLinks" class="pazo-agency-list"></ul>
    </section>
  </div>
  <dialog id="workspaceReportPreviewDialog" class="pazo-card pazo-report-preview" aria-labelledby="workspaceReportPreviewTitle">
    <div class="pazo-agency-toolbar"><h2 id="workspaceReportPreviewTitle">Prévia do relatório</h2><button id="workspaceReportPreviewClose" type="button" class="pazo-secondary">Fechar</button></div>
    <iframe id="workspaceReportPreviewFrame" title="Prévia do relatório" sandbox="allow-same-origin" referrerpolicy="no-referrer"></iframe>
  </dialog>
</main>`;
