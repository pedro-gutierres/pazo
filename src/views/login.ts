import { assetPath } from './assets';
import { PAZO_UI_SCRIPT } from './brand';
import { pub, publicHead, publicHeader } from './public-page';

/** Campo de senha com o botão "Mostrar" dentro do controle. */
export function passwordField(id: string, toggleId: string, attrs: string) {
  return `<div class="${pub.passwordWrap}"><input id="${id}" type="password" autocomplete="off" ${attrs} class="${pub.password}"><button type="button" id="${toggleId}" aria-label="Mostrar senha" class="${pub.passwordToggle}">Mostrar</button></div>`;
}

/** Login, recuperação e redefinição de senha: o mesmo miolo no Pazo e no portal da equipe. */
export function loginForms() {
  return `<div id="errorAlert" class="hidden ${pub.error}" role="alert"><span id="errorMessage"></span></div>
<div id="successAlert" class="hidden ${pub.success}" role="alert"><span id="successMessage"></span></div>

<form id="loginForm" autocomplete="off" novalidate class="${pub.form}">
  <label class="${pub.field}" for="email">E-mail
    <input id="email" type="email" autocomplete="off" required placeholder="voce@empresa.com" class="${pub.control}">
  </label>
  <div class="${pub.field}">
    <div class="${pub.fieldRow}">
      <label for="password">Senha</label>
      <button type="button" class="${pub.link}" id="forgotPasswordBtn">Esqueci minha senha</button>
    </div>
    ${passwordField('password', 'togglePassword', 'required')}
  </div>
  <button id="submitBtn" class="${pub.primary}">Entrar</button>
</form>

<form id="forgotForm" autocomplete="off" novalidate class="${pub.form} hidden">
  <label class="${pub.field}" for="forgotEmail">E-mail cadastrado
    <input id="forgotEmail" type="email" autocomplete="off" required placeholder="voce@empresa.com" class="${pub.control}">
  </label>
  <button id="forgotSubmitBtn" class="${pub.primary}">Enviar código de recuperação</button>
  <p class="${pub.back}">
    <button type="button" data-auth-action="show-login" class="${pub.link}">Voltar para o login</button>
  </p>
</form>

<form id="resetForm" autocomplete="off" novalidate class="${pub.form} hidden">
  <label class="${pub.field}" for="resetEmail">E-mail
    <input id="resetEmail" type="email" autocomplete="off" required placeholder="voce@empresa.com" readonly class="${pub.readonly}">
  </label>
  <label id="resetCodeField" class="${pub.field}" for="resetCode">Código de 6 dígitos
    <input id="resetCode" type="text" autocomplete="off" data-required-message="Informe o código de recuperação." data-pattern-message="Informe o código de 6 dígitos." pattern="[0-9]{6}" maxlength="6" inputmode="numeric" required placeholder="000000" class="${pub.code}">
  </label>
  <div class="${pub.field}">
    <label for="newPassword">Nova senha</label>
    ${passwordField('newPassword', 'toggleNewPassword', 'required minlength="8" placeholder="No mínimo 8 caracteres"')}
  </div>
  <label class="${pub.field}" for="confirmNewPassword">Confirmar nova senha
    <input id="confirmNewPassword" type="password" autocomplete="off" required minlength="8" placeholder="Repita a nova senha" class="${pub.control}">
  </label>
  <button id="resetSubmitBtn" class="${pub.primary}">Salvar nova senha</button>
  <p class="${pub.back}">
    <button type="button" data-auth-action="show-login" class="${pub.link}">Cancelar e voltar</button>
  </p>
</form>`;
}

export const LOGIN_HTML = `${publicHead('Entrar | Pazo')}
<body class="${pub.body}">
${publicHeader({ home: '/', link: { href: '/cadastro', label: 'Criar conta gratuita' } })}
<main class="${pub.main}">
<div class="${pub.intro}">
  <h1 id="authTitle" class="${pub.title}">Entrar no Pazo</h1>
  <p id="authSubtitle" class="${pub.lead}">Acompanhe seus canais, regras e conversas em um só lugar.</p>
</div>
<section class="${pub.card}">
${loginForms()}
<p id="authFooter" class="${pub.footer}">Ainda não tem conta? <a href="/cadastro">Crie sua conta grátis</a>.</p>
</section></main>
${PAZO_UI_SCRIPT}<script type="module" src="${assetPath('js/auth-pages.js')}"></script></body></html>`;
