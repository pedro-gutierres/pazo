import { assetPath } from './assets';
import { PAZO_UI_SCRIPT } from './brand';
import { passwordField } from './login';
import { pub, publicHead, publicHeader } from './public-page';

// Barra de etapas: `auth-pages.ts` marca com `is-active` as etapas já alcançadas.
const progress = 'h-1 flex-1 rounded-full bg-pz-line transition-colors [&.is-active]:bg-pz-primary';
const step =
  'flex flex-col gap-3 [&_h1]:m-0 [&_h1]:text-[22px] [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:outline-none [&_p]:m-0 [&_p]:text-[15px] [&_p]:leading-relaxed [&_p]:text-pz-muted';

export const REGISTER_HTML = `${publicHead('Crie sua conta | Pazo')}<body class="${pub.body}">
${publicHeader({ home: '/', link: { href: '/login', label: 'Já tenho conta' } })}
<main class="mx-auto flex w-full max-w-[560px] flex-col gap-4 px-5 pb-16 pt-8 sm:pt-14"><section class="${pub.card} min-h-[380px] sm:p-8" aria-label="Cadastro gratuito"><div id="errorAlert" class="hidden ${pub.error}" role="alert"><span id="errorMessage"></span></div>
<form id="registerQuiz" autocomplete="off" novalidate class="flex flex-1 flex-col gap-5">
<div class="flex gap-1.5" aria-hidden="true"><span data-progress-step="1" class="${progress} is-active"></span><span data-progress-step="2" class="${progress}"></span><span data-progress-step="3" class="${progress}"></span></div>
<p id="quizStepLabel" class="${pub.hint}" aria-live="polite">Etapa 1 de 3</p>
<section data-quiz-step="1" class="${step}"><h1 tabindex="-1">Qual é o seu e-mail?</h1><p>Enviaremos um código de 6 dígitos para confirmar seu endereço.</p><label for="email" class="${pub.field}">E-mail de acesso</label><input id="email" required type="email" maxlength="254" autocomplete="off" placeholder="voce@empresa.com" class="${pub.control}"></section>
<section data-quiz-step="2" class="${step}" hidden><h1 tabindex="-1">Confirme seu e-mail</h1><p>Digite o código de 6 dígitos enviado para <strong id="verificationEmail" class="text-pz-ink"></strong>.</p><label for="verificationCode" class="${pub.field}">Código de confirmação</label><input id="verificationCode" required type="text" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" data-pattern-message="Informe o código de 6 dígitos." data-required-message="Informe o código de 6 dígitos." maxlength="6" placeholder="000000" class="${pub.code}"><button type="button" id="resendCodeBtn" class="${pub.link} self-start">Reenviar código</button></section>
<section data-quiz-step="3" class="${step}" hidden><h1 tabindex="-1">Defina sua senha</h1><p>Use pelo menos 8 caracteres para proteger sua conta.</p><label class="${pub.field}" for="password">Senha</label>${passwordField('password', 'togglePassword', 'required minlength="8" maxlength="256"')}</section>
<div id="quizNavigation" class="mt-auto flex items-center justify-between gap-3 pt-2"><button id="quizBackBtn" type="button" class="${pub.textButton}" hidden>Voltar</button><span class="flex-1"></span><button id="quizNextBtn" type="button" class="${pub.action}">Enviar código</button><button id="submitBtn" type="submit" class="${pub.action}" hidden>Criar conta</button></div>
</form></section><p class="${pub.footer}">Sua conta começa vazia. Você configura seus negócios, catálogo e canais depois.</p></main>
${PAZO_UI_SCRIPT}<script type="module" src="${assetPath('js/auth-pages.js')}"></script></body></html>`;
