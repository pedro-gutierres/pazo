export const WORKSPACE_REQUIRED_VIEW_HTML = `
<main id="viewWorkspaceRequired" class="hidden flex-1 overflow-y-auto" aria-labelledby="dashboardPageHeader">
  <div class="pazo-workspace-picker pazo-card">
    <p id="workspaceRequiredDescription"></p>
    <label class="pazo-field" for="workspaceRequiredSearch">Buscar negócio
      <input id="workspaceRequiredSearch" type="search" placeholder="Nome do negócio">
    </label>
    <div id="workspaceRequiredList"></div>
    <button type="button" class="pazo-primary" onclick="openCreateWorkspaceModal()">Criar novo negócio</button>
  </div>
</main>`;
