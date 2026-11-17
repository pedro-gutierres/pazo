// Visual da Página de Configurações do Workspace (Exclusiva para o Criador)
export const INBOX_WORKSPACE_SETTINGS_VIEW_HTML = `
<main id="viewWorkspaceSettings" class="hidden flex-1 overflow-y-auto p-4 lg:p-8 relative">
  <!-- GATE QUANDO NENHUM WORKSPACE ESTÁ SELECIONADO -->
  <div id="viewWorkspaceSettingsNoWsGate" class="hidden absolute inset-0 z-30 bg-white/95 dark:bg-[#171717]/95 backdrop-blur-xs flex items-center justify-center p-8 text-center min-h-[400px]">
    <div class="max-w-md space-y-3">
      <div class="w-14 h-14 rounded-2xl bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-xl text-neutral-400 mx-auto mb-2"><i class="fa-solid fa-cubes-stacked"></i></div>
      <h2 class="text-xl font-bold text-neutral-900 dark:text-white">Selecione ou crie um workspace para começar</h2>
      <p class="text-xs text-neutral-500 dark:text-neutral-400">Esta tela gerencia as permissões e dados do workspace selecionado.</p>
      <div class="pt-2 flex items-center justify-center gap-2">
        <button type="button" onclick="openCreateWorkspaceModal()" class="pazo-primary px-4 py-2 rounded-xl text-xs font-bold"><i class="fa-solid fa-plus mr-1"></i> Criar novo workspace</button>
        <button type="button" onclick="toggleWorkspaceDropdown(event)" class="pazo-secondary px-4 py-2 rounded-xl text-xs font-bold"><i class="fa-solid fa-layer-group mr-1"></i> Escolher workspace</button>
      </div>
    </div>
  </div>
  <div class="max-w-5xl mx-auto space-y-6">
    <!-- Cabeçalho -->
    <div class="pazo-page-heading flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div>
        <h2 id="wsSettingsHeading" class="text-xl font-bold text-neutral-900 dark:text-white flex items-center gap-2.5">
          <i class="fa-solid fa-gear text-emerald-500 text-lg"></i>
          <span>Configurações do Workspace</span>
        </h2>
        <p class="pazo-description text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          Informações exclusivas deste ambiente de automação e controle de usuários com acesso.
        </p>
      </div>
      <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 self-start sm:self-auto">
        <i class="fa-solid fa-crown text-[10px]"></i>
        <span>Exclusivo do Criador</span>
      </span>
    </div>

    <!-- Card: Informações do Workspace -->
    <section class="pazo-card p-6 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-sm space-y-5 text-xs">
      <div class="flex items-center justify-between border-b border-neutral-100 dark:border-neutral-800 pb-3">
        <h3 class="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <i class="fa-solid fa-cube text-neutral-400"></i>
          <span>Dados do Workspace</span>
        </h3>
        <button type="button" onclick="loadWorkspaceSettingsView()" class="pazo-text-button text-xs">Atualizar</button>
      </div>

      <form id="wsEditForm" onsubmit="handleUpdateWorkspaceName(event)" class="space-y-4">
        <div>
          <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300" for="wsEditName">Nome do Workspace *</label>
          <div class="flex items-center gap-3">
            <input type="text" id="wsEditName" required minlength="2" maxlength="120"
              class="w-full px-3.5 py-2.5 bg-neutral-50 dark:bg-neutral-800/80 border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-emerald-500 text-sm">
            <button type="submit" id="btnSaveWsName" class="pazo-primary py-2.5 px-4 whitespace-nowrap text-xs font-bold">
              Salvar
            </button>
          </div>
        </div>
      </form>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
        <div class="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-800">
          <p class="pazo-field-hint">Slug da URL</p>
          <p id="wsStatSlug" class="text-sm font-mono font-bold mt-1 text-neutral-900 dark:text-white">—</p>
        </div>
        <div class="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-800">
          <p class="pazo-field-hint">Criador (Titular das Cotas)</p>
          <p id="wsStatOwner" class="text-xs font-bold mt-1 text-neutral-900 dark:text-white truncate">—</p>
          <p class="text-[10px] text-neutral-400 mt-0.5">Assinaturas e cotas descontam desta conta</p>
        </div>
        <div class="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-800">
          <p class="pazo-field-hint">Criado em</p>
          <p id="wsStatCreatedAt" class="text-xs font-semibold mt-1 text-neutral-900 dark:text-white">—</p>
        </div>
      </div>
    </section>

    <!-- Card: Gestão de Acessos de Outros Usuários -->
    <section class="pazo-card p-6 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-sm space-y-6 text-xs">
      <div>
        <h3 class="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <i class="fa-solid fa-users text-neutral-400"></i>
          <span>Gerenciar Acesso de Outros Usuários</span>
        </h3>
        <p class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          Libere acesso para outras pessoas operarem este workspace (conversas e agendamentos). As cotas e limites continuam vinculados à sua conta de criador.
        </p>
      </div>

      <!-- Formulário de Liberação de Acesso -->
      <form id="wsInviteForm" onsubmit="handleInviteWorkspaceMember(event)" class="p-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-800 space-y-3">
        <div class="flex flex-col sm:flex-row items-end gap-3">
          <div class="flex-1 w-full">
            <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300" for="wsInviteEmail">E-mail do Usuário *</label>
            <input type="email" id="wsInviteEmail" required placeholder="pessoa@exemplo.com"
              class="w-full px-3.5 py-2.5 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-emerald-500 text-xs">
          </div>
          <div class="w-full sm:w-44">
            <label class="block font-semibold mb-1 text-neutral-700 dark:text-neutral-300" for="wsInviteRole">Permissão</label>
            <select id="wsInviteRole" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-700 rounded-xl focus:outline-none focus:border-emerald-500 text-xs">
              <option value="member">Membro / Operador</option>
              <option value="admin">Administrador</option>
            </select>
          </div>
          <button type="submit" id="btnWsInviteSubmit" class="pazo-primary py-2.5 px-4 text-xs font-bold whitespace-nowrap w-full sm:w-auto inline-flex items-center justify-center gap-1.5">
            <i class="fa-solid fa-user-plus text-[11px]"></i>
            <span>Liberar acesso</span>
          </button>
        </div>
        <div id="wsInviteFeedback" class="hidden p-2.5 rounded-lg text-xs" role="alert"></div>
      </form>

      <!-- Tabela de Usuários com Acesso -->
      <div class="overflow-x-auto custom-scroll">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="bg-neutral-50 dark:bg-neutral-900/60 text-[10px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
              <th class="py-3 px-4 font-bold">Nome</th>
              <th class="py-3 px-4 font-bold">E-mail</th>
              <th class="py-3 px-4 font-bold">Papel</th>
              <th class="py-3 px-4 font-bold">Data de Acesso</th>
              <th class="py-3 px-4 font-bold text-right">Ação</th>
            </tr>
          </thead>
          <tbody id="wsMembersTableBody" class="divide-y divide-neutral-100 dark:divide-neutral-800/80">
            <tr><td colspan="5" class="py-6 text-center text-neutral-400">Carregando usuários...</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</main>
`;
