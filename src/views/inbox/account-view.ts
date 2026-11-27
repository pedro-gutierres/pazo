export const INBOX_ACCOUNT_VIEW_HTML = `
<main id="viewAccount" class="hidden flex-1 overflow-y-auto p-4 lg:p-8"><div class="max-w-5xl mx-auto space-y-6">
<section class="pazo-card text-xs">
  <label for="accountEmail" class="block font-semibold text-pazo-text mb-1.5">E-mail de acesso</label>
  <div class="flex items-start gap-3 max-w-lg">
    <div class="flex-1 min-w-0"><input id="accountEmail" type="email" required disabled class="w-full px-3 py-2"></div>
    <button type="button" id="accountEmailEdit" class="pazo-secondary" onclick="editAccountEmail()">Editar</button>
  </div>
</section>
<form id="ownPasswordForm" onsubmit="handleChangeOwnPassword(event)"
          class="pazo-card space-y-4 text-xs self-start">
          <div class="pb-3 border-b border-pazo-line">
            <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
              <i class="fa-solid fa-shield-halved text-pazo-muted" aria-hidden="true"></i>
              <span>Senha</span>
            </h3>
            <div class="flex items-center gap-3 mt-3 max-w-lg"><input type="password" value="password" disabled aria-label="Senha protegida" class="w-full px-3 py-2"><button type="button" class="pazo-secondary whitespace-nowrap" onclick="togglePasswordFields()" aria-expanded="false" aria-controls="passwordFields" id="togglePasswordFields">Alterar senha</button></div>
          </div>

          <div id="passwordFields" class="space-y-4 max-w-md" hidden>
          <div class="pazo-field">
            <label for="spCurrentPassword">Senha atual *</label>
            <input type="password" id="spCurrentPassword" required autocomplete="off" placeholder="••••••••" class="w-full">
          </div>
          <div class="pazo-field">
            <label for="spNewPassword">Nova senha * (mín. 6 caracteres)</label>
            <input type="password" id="spNewPassword" required minlength="6" autocomplete="off" placeholder="Mínimo 6 caracteres" class="w-full">
          </div>
          <div class="pazo-field">
            <label for="spConfirmPassword">Confirmar nova senha *</label>
            <input type="password" id="spConfirmPassword" required minlength="6" autocomplete="off" placeholder="Repita a nova senha" class="w-full">
          </div>

          <div class="flex items-center justify-end pt-3 border-t border-pazo-line">
            <button type="submit" id="btnChangeOwnPassword" class="pazo-primary w-full">
              <i class="fa-solid fa-key" aria-hidden="true"></i>
              <span>Atualizar minha senha</span>
            </button>
          </div>
          </div>
        </form>

<section id="settingsPanelWorkspaces" class="bg-pazo-panel border border-pazo-line rounded-2xl overflow-hidden">
        <div class="p-5 border-b border-pazo-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0">
              <i class="fa-solid fa-cubes text-pazo-muted" aria-hidden="true"></i>
              <span>Negócios disponíveis</span>
            </h3>
            <p class="text-xs text-pazo-muted mt-1">Negócios criados por você e negócios de outras contas compartilhados com você.</p>
          </div>

          <button type="button" id="btnManageAllWorkspaces" onclick="selectNavigationTab('overview')" class="pazo-secondary self-start sm:self-auto">
            <i class="fa-solid fa-table-cells-large text-[11px]" aria-hidden="true"></i>
            <span>Ir para a Visão geral</span>
          </button>
        </div>

        <div class="overflow-x-auto custom-scroll">
          <table class="w-full text-left border-collapse text-xs">
            <thead>
              <tr class="bg-pazo-soft text-[11px] text-pazo-muted border-b border-pazo-line">
                <th class="py-3 px-4 font-semibold">Negócio</th>
                <th class="py-3 px-4 font-semibold">Tipo de acesso</th>
                <th class="py-3 px-4 font-semibold">Proprietário</th>
                <th class="py-3 px-4 font-semibold">WhatsApp</th>
                <th class="py-3 px-4 font-semibold text-right">Ação</th>
              </tr>
            </thead>
            <tbody id="accountWorkspacesTableBody" class="divide-y divide-pazo-line/60">
              <tr><td colspan="5" class="py-8 text-center text-pazo-muted">Carregando negócios…</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="settingsPanelInvites" class="bg-pazo-panel border border-pazo-line rounded-2xl overflow-hidden">
        <div class="p-5 border-b border-pazo-line">
          <h3 class="text-sm font-semibold text-pazo-text flex items-center gap-2 m-0"><i class="fa-solid fa-envelope text-pazo-muted" aria-hidden="true"></i>Convites <span id="accountInvitesCount" class="hidden rounded-full bg-pazo-accent-soft text-pazo-accent border border-pazo-accent-line px-2 py-0.5 text-[10px]"></span></h3>
          <p class="text-xs text-pazo-muted mt-1">Convites para acessar negócios enviados ao seu e-mail.</p>
        </div>
        <div id="accountInvitesList" class="p-5 space-y-3" aria-live="polite"><p class="text-xs text-pazo-muted">Carregando convites…</p></div>
      </section>
</div></main>`;
