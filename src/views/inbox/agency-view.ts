export function inboxOverviewViewHtml(isHidden: boolean) { return `
<main id="viewOverview" class="${isHidden ? 'hidden ' : ''}flex-1 overflow-y-auto p-4 lg:p-8">
  <div id="overviewEmptyState" class="pazo-workspace-picker pazo-card" hidden>
    <p>Você ainda não tem negócios.</p>
    <button type="button" class="pazo-primary" onclick="openCreateWorkspaceModal()">Criar primeiro negócio</button>
  </div>
  <div id="overviewContent" class="pazo-agency">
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
  </div>
  <dialog id="agencyQuotaDialog" class="pazo-tracking-dialog pazo-card" aria-labelledby="agencyQuotaTitle">
    <form id="agencyQuotaForm" class="space-y-4">
      <h2 id="agencyQuotaTitle">Sub-cota de respostas</h2>
      <p id="agencyQuotaWorkspace" class="pazo-field-hint"></p>
      <label class="pazo-field">Teto mensal de respostas<input name="limit" type="number" min="0" step="1" placeholder="Sem teto" class="w-full max-w-[13rem]"></label>
      <p class="pazo-field-hint">Deixe em branco para usar o pool da conta sem teto individual. Use zero para bloquear novas respostas da IA.</p>
      <p id="agencyQuotaStatus" role="status" class="pazo-field-hint"></p>
      <div class="pazo-agency-actions"><button class="pazo-secondary" id="agencyQuotaCancel" type="button">Cancelar</button><button class="pazo-primary" type="submit">Salvar teto</button></div>
    </form>
  </dialog>
</main>`; }
