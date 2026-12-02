import { pz } from './pz-classes';

// Página Conta: e-mail de acesso e troca de senha (src/client/settings-page.ts).
export const INBOX_ACCOUNT_VIEW_HTML = `
<main id="viewAccount" class="hidden flex-1 overflow-y-auto"><div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
<section id="accountEmailCard" class="${pz.panel} flex flex-col gap-2 p-5">
  <label for="accountEmail" class="text-base font-semibold text-pz-ink">E-mail de acesso</label>
  <div class="flex max-w-lg items-start gap-3">
    <div class="min-w-0 flex-1"><input id="accountEmail" type="email" required disabled class="${pz.control}"></div>
    <button type="button" id="accountEmailEdit" class="${pz.secondary} min-h-11">Editar</button>
  </div>
</section>
<form id="ownPasswordForm" class="${pz.panel} flex flex-col gap-4 p-5">
  <div class="flex flex-col gap-2">
    <h3 class="m-0 text-base font-semibold text-pz-ink">Senha</h3>
    <div class="flex max-w-lg items-center gap-3"><input type="password" value="password" disabled aria-label="Senha protegida" class="${pz.control}"><button type="button" class="${pz.secondary} min-h-11 whitespace-nowrap" aria-expanded="false" aria-controls="passwordFields" id="togglePasswordFields">Alterar senha</button></div>
  </div>

  <div id="passwordFields" class="flex max-w-md flex-col gap-4 border-t border-pz-line pt-4" hidden>
    <div class="${pz.field}">
      <label for="spCurrentPassword">Senha atual *</label>
      <input type="password" id="spCurrentPassword" required autocomplete="off" placeholder="••••••••" class="${pz.control}">
    </div>
    <div class="${pz.field}">
      <label for="spNewPassword">Nova senha * (mín. 8 caracteres)</label>
      <input type="password" id="spNewPassword" required minlength="8" autocomplete="off" placeholder="Mínimo 8 caracteres" class="${pz.control}">
    </div>
    <div class="${pz.field}">
      <label for="spConfirmPassword">Confirmar nova senha *</label>
      <input type="password" id="spConfirmPassword" required minlength="8" autocomplete="off" placeholder="Repita a nova senha" class="${pz.control}">
    </div>
    <div class="flex justify-end">
      <button type="submit" id="btnChangeOwnPassword" class="${pz.primary}"><span>Atualizar minha senha</span></button>
    </div>
  </div>
</form>
</div></main>`;
