import {
  PAZO_FONT_LINK,
  PAZO_PUBLIC_THEME_BUTTON,
  PAZO_PUBLIC_THEME_INIT,
  PAZO_STYLE_LINKS,
  PAZO_UI_SCRIPT,
} from './brand';

export const REGISTER_HTML = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Crie sua conta | Pazo</title>${PAZO_PUBLIC_THEME_INIT}${PAZO_STYLE_LINKS}${PAZO_FONT_LINK}</head><body class="pazo-public pazo-quiz-page"><div class="pazo-public-header-wrap"><header class="pazo-public-header"><a href="/" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a><div class="pazo-public-header-end">${PAZO_PUBLIC_THEME_BUTTON}<a href="/login" class="pazo-text-button">Já tenho conta</a></div></header></div>
<main class="pazo-quiz-layout"><section class="pazo-card pazo-quiz-card" aria-label="Cadastro gratuito"><div id="errorAlert" class="hidden pazo-note pazo-auth-error" role="alert"><span id="errorMessage"></span></div>
<form id="registerQuiz" autocomplete="off" novalidate>
<div class="pazo-quiz-progress" aria-hidden="true"><span data-progress-step="1" class="is-active"></span><span data-progress-step="2"></span><span data-progress-step="3"></span></div>
<p id="quizStepLabel" class="pazo-field-hint" aria-live="polite">Etapa 1 de 3</p>
<section data-quiz-step="1"><h1 tabindex="-1">Qual é o seu e-mail?</h1><p>Enviaremos um código de 6 dígitos para confirmar seu endereço.</p><label for="email" class="pazo-field">E-mail de acesso</label><input id="email" required type="email" maxlength="254" autocomplete="off" placeholder="voce@empresa.com"></section>
<section data-quiz-step="2" hidden><h1 tabindex="-1">Confirme seu e-mail</h1><p>Digite o código de 6 dígitos enviado para <strong id="verificationEmail"></strong>.</p><label for="verificationCode" class="pazo-field">Código de confirmação</label><input id="verificationCode" required type="text" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" data-pattern-message="Informe o código de 6 dígitos." data-required-message="Informe o código de 6 dígitos." maxlength="6" placeholder="000000" class="pazo-code-input"><button type="button" id="resendCodeBtn" class="pazo-text-button">Reenviar código</button></section>
<section data-quiz-step="3" hidden><h1 tabindex="-1">Defina sua senha</h1><p>Use pelo menos 8 caracteres para proteger sua conta.</p><label class="pazo-field" for="password">Senha</label><div class="pazo-password-field"><input id="password" required type="password" minlength="8" maxlength="256" autocomplete="off"><button type="button" id="togglePassword" class="pazo-password-toggle" aria-label="Mostrar senha">Mostrar</button></div></section>
<div id="quizNavigation" class="pazo-quiz-navigation"><button id="quizBackBtn" type="button" class="pazo-text-button" hidden>Voltar</button><button id="quizNextBtn" type="button" class="pazo-primary">Enviar código</button><button id="submitBtn" type="submit" class="pazo-primary" hidden>Criar conta</button></div>
</form></section><p class="pazo-quiz-note">Sua conta começa vazia. Você configura seus negócios, catálogo e canais depois.</p></main>
${PAZO_UI_SCRIPT}<script type="module" src="/js/auth-pages.js?v=2"></script></body></html>`;
