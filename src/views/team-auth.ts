import { assetPath } from './assets';
import type { AccountTeamRecord } from '../shared/types';
import { escapeHtml, safeJsonForScript } from '../shared/http';
import { PAZO_UI_SCRIPT } from './brand';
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
<main class="${pub.main}"><div id="authRoot" class="contents" data-auth-page="login"></div></main>
<script id="pazo-auth-context" type="application/json">${authContext}</script>
${PAZO_UI_SCRIPT}<script type="module" src="${assetPath('js/auth-pages.js')}"></script></body></html>`;
}

export function teamInviteHtml(team: AccountTeamRecord, token: string): string {
  const safeTeamName = escapeHtml(team.name);
  const authContext = safeJsonForScript({ teamName: team.name, inviteToken: token });
  return `${publicHead(`Convite · ${safeTeamName} | Pazo`)}
<body class="${pub.body}">
${publicHeader({ teamName: safeTeamName, link: { href: '/login', label: 'Já tenho acesso' } })}
<main class="${pub.main}"><div id="authRoot" class="contents" data-auth-page="invite"></div></main>
<script id="pazo-auth-context" type="application/json">${authContext}</script>
${PAZO_UI_SCRIPT}<script type="module" src="${assetPath('js/auth-pages.js')}"></script></body></html>`;
}
