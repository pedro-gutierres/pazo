export const INBOX_TEAM_VIEW_HTML = `
<main id="viewTeam" class="hidden flex-1 overflow-y-auto p-4 lg:p-8" aria-labelledby="dashboardPageHeader">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
    <!-- Card 1: Portal da equipe (Nome e Subdomínio dinâmico) -->
    <section id="teamPortalCard" class="pazo-card space-y-5 text-xs">
      <div class="border-b border-pazo-line pb-3">
        <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
          <i class="fa-solid fa-globe text-pazo-muted" aria-hidden="true"></i>
          <span>Portal da equipe</span>
        </h3>
        <p class="text-xs text-pazo-muted mt-1 mb-0">
          Defina o nome da equipe e o endereço exclusivo onde seus atendentes e gestores farão login.
        </p>
      </div>

      <form id="teamPortalForm" onsubmit="handleSaveTeamPortal(event)" class="space-y-4">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label class="pazo-field" for="teamNameInput">
            <span>Nome da equipe *</span>
            <input id="teamNameInput" type="text" required minlength="2" maxlength="80" placeholder="Ex: Clínica Viva" oninput="handleTeamNameInput()" class="w-full">
          </label>

          <div class="pazo-field">
            <label for="teamSlugInput">Endereço do portal *</label>
            <div class="pazo-subdomain-field">
              <input id="teamSlugInput" type="text" required minlength="3" maxlength="40" pattern="[a-z0-9-]+" placeholder="clinica-viva" autocomplete="off" spellcheck="false" oninput="handleTeamSlugInput()">
              <span id="teamDomainSuffix" class="pazo-subdomain-suffix">.pazo.dev</span>
            </div>
            <p id="teamSlugStatus" class="pazo-field-hint mt-1" role="status" aria-live="polite"></p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <button type="submit" id="btnSaveTeamPortal" class="pazo-primary">
            <span id="btnSaveTeamPortalText">Salvar portal da equipe</span>
          </button>
        </div>
      </form>

      <div id="teamPortalLinkBar" class="hidden p-3.5 rounded-xl bg-pazo-soft border border-pazo-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="min-w-0">
          <p class="text-[11px] font-semibold text-pazo-muted m-0">Endereço de acesso da equipe</p>
          <p id="teamPortalUrlText" class="text-xs font-semibold text-pazo-text truncate mt-0.5 mb-0"></p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button type="button" id="btnCopyTeamPortalUrl" class="pazo-secondary" onclick="copyTeamPortalUrl()">
            <i class="fa-regular fa-copy text-[11px]" aria-hidden="true"></i>
            <span>Copiar link</span>
          </button>
          <a id="teamPortalOpenLink" href="#" target="_blank" rel="noopener noreferrer" class="pazo-secondary" style="text-decoration:none;">
            <i class="fa-solid fa-arrow-up-right-from-square text-[11px]" aria-hidden="true"></i>
            <span>Abrir</span>
          </a>
        </div>
      </div>
    </section>

    <!-- Card 2: Convidar membro -->
    <section id="teamInviteCard" class="pazo-card space-y-5 text-xs">
      <div class="border-b border-pazo-line pb-3">
        <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
          <i class="fa-solid fa-user-plus text-pazo-muted" aria-hidden="true"></i>
          <span>Convidar membro</span>
        </h3>
        <p class="text-xs text-pazo-muted mt-1 mb-0">
          Enviaremos um link de convite por e-mail para o convidado criar sua senha e acessar apenas o que você liberar.
        </p>
      </div>

      <div id="teamInviteLockNotice" class="p-3.5 rounded-xl bg-pazo-soft border border-pazo-line text-pazo-muted">
        Configure e salve o <strong>Portal da equipe</strong> acima para começar a enviar convites.
      </div>

      <form id="teamInviteForm" onsubmit="handleSendTeamInvite(event)" class="hidden space-y-4">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label class="pazo-field" for="teamInviteName">
            <span>Nome *</span>
            <input id="teamInviteName" type="text" required minlength="2" maxlength="80" placeholder="Ex: Marina Costa" class="w-full">
          </label>
          <label class="pazo-field" for="teamInviteEmail">
            <span>E-mail *</span>
            <input id="teamInviteEmail" type="email" required placeholder="marina@empresa.com" class="w-full">
          </label>
        </div>

        <fieldset class="space-y-2 border-0 p-0 m-0">
          <legend class="font-semibold text-pazo-text mb-2">Papel na equipe *</legend>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label class="pazo-team-role-option cursor-pointer">
              <input type="radio" name="teamInviteRole" value="member" checked>
              <div>
                <span class="font-semibold text-pazo-text block">Atendente</span>
                <span class="text-[11px] text-pazo-muted block mt-0.5">Acessa apenas Conversas, Funil e Agenda dos negócios liberados.</span>
              </div>
            </label>
            <label class="pazo-team-role-option cursor-pointer">
              <input type="radio" name="teamInviteRole" value="admin">
              <div>
                <span class="font-semibold text-pazo-text block">Gestor</span>
                <span class="text-[11px] text-pazo-muted block mt-0.5">Configura e opera os negócios liberados + Visão geral filtrada. Sem Equipe ou Plano.</span>
              </div>
            </label>
          </div>
        </fieldset>

        <div class="pt-3 border-t border-pazo-line/60">
          <fieldset class="space-y-2.5 border-0 p-0 m-0">
            <legend class="font-semibold text-pazo-text mb-1">Negócios liberados *</legend>
            <label class="pazo-checkbox-line cursor-pointer text-pazo-text">
              <input type="checkbox" id="teamInviteAllWorkspaces" checked onchange="syncTeamInviteWorkspaceScope()">
              <span>Todos os negócios (inclui novos negócios criados no futuro)</span>
            </label>
            <div id="teamInviteWorkspacesList" class="hidden grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1"></div>
          </fieldset>
        </div>

        <div class="flex flex-wrap items-center gap-3 pt-1">
          <button type="submit" id="btnSendTeamInvite" class="pazo-primary">
            <i class="fa-regular fa-paper-plane text-[11px]" aria-hidden="true"></i>
            <span>Enviar convite</span>
          </button>
        </div>
      </form>

      <div id="teamInviteLinkBanner" class="hidden p-3.5 rounded-xl bg-pazo-soft border border-pazo-line space-y-2" role="status" aria-live="polite">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p id="teamInviteLinkMessage" class="text-xs font-semibold text-pazo-text m-0"></p>
          <button type="button" id="btnCopyLastInviteLink" class="pazo-secondary shrink-0" onclick="copyLastTeamInviteUrl()">
            <i class="fa-regular fa-copy text-[11px]" aria-hidden="true"></i>
            <span>Copiar link do convite</span>
          </button>
        </div>
        <p id="teamInviteLinkValue" class="text-[11px] text-pazo-muted break-all m-0"></p>
      </div>
    </section>

    <!-- Card 3: Membros ativos & Convites pendentes -->
    <section id="teamDirectoryCard" class="pazo-card space-y-6 text-xs">
      <div class="space-y-3">
        <div class="flex items-center justify-between border-b border-pazo-line pb-3">
          <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
            <i class="fa-solid fa-users text-pazo-muted" aria-hidden="true"></i>
            <span>Membros da equipe</span>
            <span id="teamMembersCount" class="rounded-full bg-pazo-soft border border-pazo-line px-2 py-0.5 text-[10px] font-semibold text-pazo-muted">0</span>
          </h3>
        </div>
        <div class="overflow-x-auto custom-scroll border border-pazo-line rounded-xl">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="bg-pazo-soft text-[11px] text-pazo-muted border-b border-pazo-line">
                <th class="py-3 px-4 font-semibold">Membro</th>
                <th class="py-3 px-4 font-semibold">Papel</th>
                <th class="py-3 px-4 font-semibold">Negócios liberados</th>
                <th class="py-3 px-4 font-semibold text-right">Ações</th>
              </tr>
            </thead>
            <tbody id="teamMembersTableBody" class="divide-y divide-pazo-line/60">
              <tr><td colspan="4" class="py-6 text-center text-pazo-muted">Carregando equipe…</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div id="teamInvitesSection" class="space-y-3 hidden">
        <div class="flex items-center justify-between border-b border-pazo-line pb-3">
          <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
            <i class="fa-regular fa-envelope text-pazo-muted" aria-hidden="true"></i>
            <span>Convites pendentes</span>
            <span id="teamInvitesCount" class="rounded-full bg-pazo-soft border border-pazo-line px-2 py-0.5 text-[10px] font-semibold text-pazo-muted">0</span>
          </h3>
        </div>
        <div class="overflow-x-auto custom-scroll border border-pazo-line rounded-xl">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="bg-pazo-soft text-[11px] text-pazo-muted border-b border-pazo-line">
                <th class="py-3 px-4 font-semibold">Convidado</th>
                <th class="py-3 px-4 font-semibold">Papel</th>
                <th class="py-3 px-4 font-semibold">Negócios liberados</th>
                <th class="py-3 px-4 font-semibold text-right">Ações</th>
              </tr>
            </thead>
            <tbody id="teamInvitesTableBody" class="divide-y divide-pazo-line/60"></tbody>
          </table>
        </div>
      </div>
    </section>
  </div>
</main>
`;
