// Visual da Página de Configurações do Negócio
export const INBOX_WORKSPACE_SETTINGS_VIEW_HTML = `
<main id="viewWorkspaceSettings" class="hidden flex-1 overflow-y-auto p-4 lg:p-8 relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <!-- Card: Informações do Negócio -->
    <section class="pazo-card p-6 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-sm space-y-5 text-xs">
      <div class="flex items-center justify-between border-b border-neutral-100 dark:border-neutral-800 pb-3">
        <h3 class="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <i class="fa-solid fa-cube text-neutral-400"></i>
          <span>Dados do Negócio</span>
        </h3>
        <button type="button" onclick="loadWorkspaceSettingsView()" class="pazo-text-button text-xs">Atualizar</button>
      </div>

      <form class="space-y-4" onsubmit="handleUpdateWorkspaceName(event)">
        <label class="pazo-field">Nome do negócio<input id="wsEditName" required minlength="2" maxlength="120"></label>
        <div class="pt-1">
          <label class="flex items-center gap-2 cursor-pointer font-medium text-neutral-800 dark:text-neutral-200">
            <input type="checkbox" id="wsEditHealth" class="rounded text-[var(--pazo-accent)] focus:ring-0">
            <span>O negócio faz parte do nicho de saúde?</span>
          </label>
        </div>
        <button id="btnSaveWsName" type="submit" class="pazo-primary">Salvar</button>
      </form>
    </section>
    <!-- Card: Gestão de Acessos de Outros Usuários -->
    <section class="pazo-card p-6 bg-white dark:bg-[#171717] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-sm space-y-6 text-xs">
      <div>
        <h3 class="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <i class="fa-solid fa-users text-neutral-400"></i>
          <span>Gerenciar Acesso de Outros Usuários</span>
        </h3>
        <p class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          Convide outras pessoas por e-mail. O acesso será liberado quando elas aceitarem o convite na página Conta.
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
              <option value="member">Membro</option>
              <option value="admin">Adm</option>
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
              <th class="py-3 px-4 font-bold">Data</th>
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
