export function inboxOverviewViewHtml(isHidden: boolean) {
  return `
<main id="viewOverview" class="${isHidden ? 'hidden ' : ''}flex-1 overflow-y-auto p-4 lg:p-8">
  <div id="overviewEmptyState" class="pazo-workspace-picker pazo-card" hidden>
    <p>Você ainda não tem workspaces.</p>
    <button id="btnCreateFirstWorkspace" type="button" class="pazo-primary">Criar primeiro workspace</button>
  </div>
  <div id="overviewContent" class="pazo-overview">
    <p id="overviewStatus" role="status" class="pazo-field-hint"></p>
    <section id="overviewAlertPanel" class="pazo-card" aria-labelledby="overviewAlertHeading" hidden>
      <h2 id="overviewAlertHeading">Alertas operacionais</h2>
      <ul id="overviewAlerts" class="pazo-overview-list"></ul>
    </section>
    <section class="pazo-card" aria-labelledby="overviewResultsHeading">
      <div class="pazo-overview-toolbar">
        <h2 id="overviewResultsHeading">Resultados</h2>
        <label class="pazo-field">Período<select id="overviewPeriod"><option value="today">Hoje</option><option value="7d">Últimos 7 dias</option><option value="30d" selected>Últimos 30 dias</option><option value="this_month">Este mês</option><option value="last_month">Mês anterior</option></select></label>
      </div>
      <div id="overviewMetrics" class="pazo-overview-metrics"></div>
    </section>
    <section id="overviewPoolPanel" class="pazo-card" aria-labelledby="overviewPoolHeading" hidden>
      <h2 id="overviewPoolHeading">Respostas da IA do seu plano</h2>
      <div id="overviewPool"></div>
    </section>
    <section id="overviewWorkspacesPanel" class="pazo-card" aria-labelledby="overviewWorkspacesHeading">
      <div class="pazo-overview-toolbar">
        <h2 id="overviewWorkspacesHeading">Workspaces</h2>
        <label class="pazo-field">Buscar<input id="overviewSearch" type="search" placeholder="Nome do workspace"></label>
        <label class="pazo-field">Status<select id="overviewFilter"><option value="">Todos</option><option value="alerts">Com alerta</option><option value="connected">Conectados</option><option value="paused">IA pausada</option></select></label>
      </div>
      <div class="pazo-overview-table">
        <table><thead><tr><th scope="col">Negócio</th><th scope="col">Canais</th><th scope="col">Leads</th><th scope="col">Agendamentos</th><th scope="col">Vendas</th><th scope="col">Limite de respostas</th><th scope="col">Ações</th></tr></thead><tbody id="overviewRows"></tbody></table>
      </div>
    </section>
  </div>
  <dialog id="overviewQuotaDialog" class="pazo-tracking-dialog pazo-card" aria-labelledby="overviewQuotaTitle">
    <form id="overviewQuotaForm" class="space-y-4">
      <h2 id="overviewQuotaTitle">Limite de respostas deste workspace</h2>
      <p id="overviewQuotaWorkspace" class="pazo-field-hint"></p>
      <label class="pazo-field">Limite mensal de respostas<input name="limit" type="number" min="0" step="1" placeholder="Sem limite individual" class="w-full max-w-[13rem]"></label>
      <p class="pazo-field-hint">Deixe em branco para usar o total do seu plano sem limite individual. Use zero para pausar novas respostas da IA neste workspace.</p>
      <p id="overviewQuotaStatus" role="status" class="pazo-field-hint"></p>
      <div class="pazo-overview-actions"><button class="pazo-secondary" id="overviewQuotaCancel" type="button">Cancelar</button><button class="pazo-primary" type="submit">Salvar limite</button></div>
    </form>
  </dialog>
</main>`;
}
