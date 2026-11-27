export const INBOX_ACCOUNT_VIEW_HTML = `
<main id="viewAccount" class="hidden flex-1 overflow-y-auto p-4 lg:p-8"><div class="max-w-5xl mx-auto space-y-6">
<section id="accountEmailCard" class="pazo-card text-xs">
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
</div></main>`;
