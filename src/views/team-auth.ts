import type { AccountTeamRecord } from '../shared/types';
import { escapeHtml, safeJsonForScript } from '../shared/http';
import {
  PAZO_FONT_LINK,
  PAZO_PUBLIC_THEME_BUTTON,
  PAZO_PUBLIC_THEME_INIT,
  PAZO_STYLE_LINKS,
  PAZO_UI_SCRIPT,
} from './brand';

export function teamNotFoundHtml(slug: string, baseDomain: string): string {
  const safeSlug = escapeHtml(slug);
  const safeDomain = escapeHtml(baseDomain);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Portal não encontrado | Pazo</title>${PAZO_PUBLIC_THEME_INIT}${PAZO_STYLE_LINKS}${PAZO_FONT_LINK}</head>
<body class="pazo-public">
<div class="pazo-public-header-wrap"><header class="pazo-public-header"><a href="https://${safeDomain}" class="pazo-brand" aria-label="Pazo"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a><div class="pazo-public-header-end">${PAZO_PUBLIC_THEME_BUTTON}</div></header></div>
<main class="pazo-auth-single">
  <div class="pazo-auth-intro">
    <h1>Portal de equipe não encontrado</h1>
    <p>O endereço <strong>${safeSlug}.${safeDomain}</strong> não corresponde a nenhuma equipe ativa.</p>
  </div>
  <section class="pazo-card" style="text-align:center;">
    <p class="pazo-field-hint" style="margin-bottom:1.25rem;">Verifique se o endereço foi digitado corretamente ou peça ao responsável da equipe o link atualizado.</p>
    <a href="https://${safeDomain}" class="pazo-primary" style="display:inline-flex;justify-content:center;text-decoration:none;">Ir para pazo.dev</a>
  </section>
</main>
${PAZO_UI_SCRIPT}</body></html>`;
}

export function teamLoginHtml(team: AccountTeamRecord): string {
  const safeTeamName = escapeHtml(team.name);
  const authContext = safeJsonForScript({ teamName: team.name });
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrar · ${safeTeamName} | Pazo</title>${PAZO_PUBLIC_THEME_INIT}${PAZO_STYLE_LINKS}${PAZO_FONT_LINK}</head>
<body class="pazo-public">
<div class="pazo-public-header-wrap"><header class="pazo-public-header"><div class="pazo-brand"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span><span class="pazo-team-header-sep" aria-hidden="true">·</span><span class="pazo-team-header-name">${safeTeamName}</span></div><div class="pazo-public-header-end">${PAZO_PUBLIC_THEME_BUTTON}</div></header></div>
<main class="pazo-auth-single">
<div class="pazo-auth-intro">
  <h1 id="authTitle">Entrar em ${safeTeamName}</h1>
  <p id="authSubtitle">Acesse o portal da equipe com seu e-mail e senha.</p>
</div>
<section class="pazo-card">
<div id="errorAlert" class="hidden pazo-note pazo-auth-error" role="alert"><span id="errorMessage"></span></div>
<div id="successAlert" class="hidden pazo-note pazo-auth-success" role="alert"><span id="successMessage"></span></div>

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

<form id="forgotForm" autocomplete="off" novalidate class="pazo-auth-form hidden">
  <label class="pazo-field" for="forgotEmail">E-mail cadastrado
    <input id="forgotEmail" type="email" autocomplete="off" required placeholder="voce@empresa.com">
  </label>
  <button id="forgotSubmitBtn" class="pazo-primary">Enviar código de recuperação</button>
  <p class="pazo-auth-back">
    <button type="button" data-auth-action="show-login" class="pazo-inline-link">Voltar para o login</button>
  </p>
</form>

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
</section></main>
<script id="pazo-auth-context" type="application/json">${authContext}</script>
${PAZO_UI_SCRIPT}<script type="module" src="/js/auth-pages.js?v=2"></script></body></html>`;
}

export function teamInviteHtml(team: AccountTeamRecord, token: string): string {
  const safeTeamName = escapeHtml(team.name);
  const authContext = safeJsonForScript({ inviteToken: token });
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Convite · ${safeTeamName} | Pazo</title>${PAZO_PUBLIC_THEME_INIT}${PAZO_STYLE_LINKS}${PAZO_FONT_LINK}</head>
<body class="pazo-public">
<div class="pazo-public-header-wrap"><header class="pazo-public-header"><div class="pazo-brand"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span><span class="pazo-team-header-sep" aria-hidden="true">·</span><span class="pazo-team-header-name">${safeTeamName}</span></div><div class="pazo-public-header-end">${PAZO_PUBLIC_THEME_BUTTON}<a href="/login" class="pazo-text-button">Já tenho acesso</a></div></header></div>
<main class="pazo-auth-single">
  <div class="pazo-auth-intro">
    <h1 id="inviteTitle">Convite para ${safeTeamName}</h1>
    <p id="inviteSubtitle">Validando seu convite...</p>
  </div>
  <section class="pazo-card">
    <div id="inviteError" class="hidden pazo-note pazo-auth-error" role="alert"><span id="inviteErrorMsg"></span></div>
    <div id="inviteLoading" class="pazo-field-hint" style="text-align:center;padding:1rem 0;">Verificando detalhes do convite…</div>

    <div id="inviteInvalidBox" class="hidden" style="text-align:center;padding:0.5rem 0;">
      <p id="inviteInvalidText" class="pazo-field-hint" style="margin-bottom:1.25rem;"></p>
      <a href="/login" class="pazo-secondary" style="display:inline-flex;justify-content:center;text-decoration:none;">Ir para o login da equipe</a>
    </div>

    <form id="inviteAcceptForm" autocomplete="off" novalidate class="pazo-auth-form hidden">
      <div id="inviteSummaryBox" class="pazo-note" style="margin-bottom:0.25rem;"></div>

      <label class="pazo-field" for="inviteEmail">E-mail convidado
        <input id="inviteEmail" type="email" readonly class="pazo-readonly-input">
      </label>

      <label class="pazo-field hidden" id="inviteNameWrap" for="inviteName">Seu nome
        <input id="inviteName" type="text" maxlength="80" placeholder="Seu nome completo">
      </label>

      <label class="pazo-field" for="invitePassword">
        <span id="invitePasswordLabel">Criar senha</span>
        <div class="pazo-password-field">
          <input id="invitePassword" type="password" autocomplete="off" required minlength="8" placeholder="No mínimo 8 caracteres">
          <button type="button" id="toggleInvitePassword" aria-label="Mostrar senha" class="pazo-password-toggle">Mostrar</button>
        </div>
      </label>

      <label class="pazo-field hidden" id="inviteConfirmWrap" for="inviteConfirmPassword">Confirmar senha
        <input id="inviteConfirmPassword" type="password" autocomplete="off" minlength="8" placeholder="Repita sua senha">
      </label>

      <button id="inviteSubmitBtn" type="submit" class="pazo-primary">Aceitar convite e entrar</button>
    </form>
  </section>
</main>
<script id="pazo-auth-context" type="application/json">${authContext}</script>
${PAZO_UI_SCRIPT}<script type="module" src="/js/auth-pages.js?v=2"></script></body></html>`;
}
