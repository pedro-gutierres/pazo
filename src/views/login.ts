import {
  PAZO_FONT_LINK,
  PAZO_PUBLIC_THEME_BUTTON,
  PAZO_PUBLIC_THEME_INIT,
  PAZO_STYLE_LINKS,
  PAZO_UI_SCRIPT,
} from './brand';

export const LOGIN_HTML = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrar | Pazo</title>${PAZO_PUBLIC_THEME_INIT}${PAZO_STYLE_LINKS}${PAZO_FONT_LINK}</head>
<body class="pazo-public">
<div class="pazo-public-header-wrap"><header class="pazo-public-header"><a href="/" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a><div class="pazo-public-header-end">${PAZO_PUBLIC_THEME_BUTTON}<a href="/cadastro" class="pazo-text-button">Criar conta gratuita</a></div></header></div>
<main class="pazo-auth-single">
<div class="pazo-auth-intro">
  <h1 id="authTitle">Entrar no Pazo</h1>
  <p id="authSubtitle">Acompanhe seus canais, regras e conversas em um só lugar.</p>
</div>
<section class="pazo-card">
<div id="errorAlert" class="hidden pazo-note pazo-auth-error" role="alert"><span id="errorMessage"></span></div>
<div id="successAlert" class="hidden pazo-note pazo-auth-success" role="alert"><span id="successMessage"></span></div>

<!-- Formulário de Login -->
<form id="loginForm" autocomplete="off" novalidate class="pazo-auth-form">
  <label class="pazo-field" for="email">E-mail
    <input id="email" type="email" autocomplete="off" required placeholder="voce@empresa.com">
  </label>
  <label class="pazo-field" for="password">
    <div class="pazo-field-row">
      <span>Senha</span>
      <button type="button" class="pazo-inline-link" id="forgotPasswordBtn">Esqueci minha senha</button>
    </div>
    <div class="pazo-password-field">
      <input id="password" type="password" autocomplete="off" required>
      <button type="button" id="togglePassword" aria-label="Mostrar senha" class="pazo-password-toggle">Mostrar</button>
    </div>
  </label>
  <button id="submitBtn" class="pazo-primary">Entrar</button>
</form>

<!-- Formulário de Esqueci Minha Senha (Solicitar Código) -->
<form id="forgotForm" autocomplete="off" novalidate class="pazo-auth-form hidden">
  <label class="pazo-field" for="forgotEmail">E-mail cadastrado
    <input id="forgotEmail" type="email" autocomplete="off" required placeholder="voce@empresa.com">
  </label>
  <button id="forgotSubmitBtn" class="pazo-primary">Enviar código de recuperação</button>
  <p class="pazo-auth-back">
    <button type="button" data-auth-action="show-login" class="pazo-inline-link">Voltar para o login</button>
  </p>
</form>

<!-- Formulário de Redefinição com Código -->
<form id="resetForm" autocomplete="off" novalidate class="pazo-auth-form hidden">
  <label class="pazo-field" for="resetEmail">E-mail
    <input id="resetEmail" type="email" autocomplete="off" required placeholder="voce@empresa.com" readonly class="pazo-readonly-input">
  </label>
  <label id="resetCodeField" class="pazo-field" for="resetCode">Código de 6 dígitos
    <input id="resetCode" type="text" autocomplete="off" data-required-message="Informe o código de recuperação." data-pattern-message="Informe o código de 6 dígitos." pattern="[0-9]{6}" maxlength="6" inputmode="numeric" required placeholder="000000" class="pazo-code-input">
  </label>
  <label class="pazo-field" for="newPassword">Nova senha
    <div class="pazo-password-field">
      <input id="newPassword" type="password" autocomplete="off" required minlength="8" placeholder="No mínimo 8 caracteres">
      <button type="button" id="toggleNewPassword" aria-label="Mostrar senha" class="pazo-password-toggle">Mostrar</button>
    </div>
  </label>
  <label class="pazo-field" for="confirmNewPassword">Confirmar nova senha
    <input id="confirmNewPassword" type="password" autocomplete="off" required minlength="8" placeholder="Repita a nova senha">
  </label>
  <button id="resetSubmitBtn" class="pazo-primary">Salvar nova senha</button>
  <p class="pazo-auth-back">
    <button type="button" data-auth-action="show-login" class="pazo-inline-link">Cancelar e voltar</button>
  </p>
</form>

<p id="authFooter" class="pazo-auth-footer">Ainda não tem conta? <a href="/cadastro">Crie sua conta grátis</a>.</p>
</section></main>
${PAZO_UI_SCRIPT}<script type="module" src="/js/auth-pages.js?v=2"></script></body></html>`;
