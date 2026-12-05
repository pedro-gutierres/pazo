import { assetPath } from './assets';
import type { AccountTeamRecord } from '../shared/types';
import { escapeHtml, safeJsonForScript } from '../shared/http';
import { PAZO_UI_SCRIPT } from './brand';
import { loginForms, passwordField } from './login';
import { pub, publicHead, publicHeader } from './public-page';

export function teamNotFoundHtml(slug: string, baseDomain: string): string {
  const safeSlug = escapeHtml(slug);
  const safeDomain = escapeHtml(baseDomain);
  return `${publicHead('Portal não encontrado | Pazo')}
<body class="${pub.body}">
${publicHeader({ home: `https://${safeDomain}` })}
<main class="${pub.main}">
  <div class="${pub.intro}">
    <h1 class="${pub.title}">Portal de equipe não encontrado</h1>
    <p class="${pub.lead}">O endereço <strong class="text-pz-ink">${safeSlug}.${safeDomain}</strong> não corresponde a nenhuma equipe ativa.</p>
  </div>
  <section class="${pub.card} items-center text-center">
    <p class="${pub.hint}">Verifique se o endereço foi digitado corretamente ou peça ao responsável da equipe o link atualizado.</p>
    <a href="https://${safeDomain}" class="${pub.action}">Ir para pazo.dev</a>
  </section>
</main>
${PAZO_UI_SCRIPT}</body></html>`;
}

export function teamLoginHtml(team: AccountTeamRecord): string {
  const safeTeamName = escapeHtml(team.name);
  const authContext = safeJsonForScript({ teamName: team.name });
  return `${publicHead(`Entrar · ${safeTeamName} | Pazo`)}
<body class="${pub.body}">
${publicHeader({ teamName: safeTeamName })}
<main class="${pub.main}">
<div class="${pub.intro}">
  <h1 id="authTitle" class="${pub.title}">Entrar em ${safeTeamName}</h1>
  <p id="authSubtitle" class="${pub.lead}">Acesse o portal da equipe com seu e-mail e senha.</p>
</div>
<section class="${pub.card}">
${loginForms()}
</section></main>
<script id="pazo-auth-context" type="application/json">${authContext}</script>
${PAZO_UI_SCRIPT}<script type="module" src="${assetPath('js/auth-pages.js')}"></script></body></html>`;
}

export function teamInviteHtml(team: AccountTeamRecord, token: string): string {
  const safeTeamName = escapeHtml(team.name);
  const authContext = safeJsonForScript({ inviteToken: token });
  return `${publicHead(`Convite · ${safeTeamName} | Pazo`)}
<body class="${pub.body}">
${publicHeader({ teamName: safeTeamName, link: { href: '/login', label: 'Já tenho acesso' } })}
<main class="${pub.main}">
  <div class="${pub.intro}">
    <h1 id="inviteTitle" class="${pub.title}">Convite para ${safeTeamName}</h1>
    <p id="inviteSubtitle" class="${pub.lead}">Validando seu convite...</p>
  </div>
  <section class="${pub.card}">
    <div id="inviteError" class="hidden ${pub.error}" role="alert"><span id="inviteErrorMsg"></span></div>
    <div id="inviteLoading" class="${pub.hint} py-4 text-center">Verificando detalhes do convite…</div>

    <div id="inviteInvalidBox" class="hidden flex-col items-center gap-4 py-2 text-center [&:not(.hidden)]:flex">
      <p id="inviteInvalidText" class="${pub.hint}"></p>
      <a href="/login" class="${pub.secondary}">Ir para o login da equipe</a>
    </div>

    <form id="inviteAcceptForm" autocomplete="off" novalidate class="${pub.form} hidden">
      <div id="inviteSummaryBox" class="${pub.note}"></div>

      <label class="${pub.field}" for="inviteEmail">E-mail convidado
        <input id="inviteEmail" type="email" readonly class="${pub.readonly}">
      </label>

      <label class="${pub.field} hidden" id="inviteNameWrap" for="inviteName">Seu nome
        <input id="inviteName" type="text" maxlength="80" placeholder="Seu nome completo" class="${pub.control}">
      </label>

      <div class="${pub.field}">
        <label id="invitePasswordLabel" for="invitePassword">Criar senha</label>
        ${passwordField('invitePassword', 'toggleInvitePassword', 'required minlength="8" placeholder="No mínimo 8 caracteres"')}
      </div>

      <label class="${pub.field} hidden" id="inviteConfirmWrap" for="inviteConfirmPassword">Confirmar senha
        <input id="inviteConfirmPassword" type="password" autocomplete="off" minlength="8" placeholder="Repita sua senha" class="${pub.control}">
      </label>

      <button id="inviteSubmitBtn" type="submit" class="${pub.primary}">Aceitar convite e entrar</button>
    </form>
  </section>
</main>
<script id="pazo-auth-context" type="application/json">${authContext}</script>
${PAZO_UI_SCRIPT}<script type="module" src="${assetPath('js/auth-pages.js')}"></script></body></html>`;
}
