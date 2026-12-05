import { assetPath } from './assets';
import { PAZO_UI_SCRIPT } from './brand';
import { pub, publicHead, publicHeader } from './public-page';

export const LOGIN_HTML = `${publicHead('Entrar | Pazo')}
<body class="${pub.body}">
${publicHeader({ home: '/', link: { href: '/cadastro', label: 'Criar conta gratuita' } })}
<main class="${pub.main}">
<div id="authRoot" class="contents" data-auth-page="login"></div></main>
${PAZO_UI_SCRIPT}<script type="module" src="${assetPath('js/auth-pages.js')}"></script></body></html>`;
