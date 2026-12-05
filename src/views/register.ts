import { assetPath } from './assets';
import { PAZO_UI_SCRIPT } from './brand';
import { pub, publicHead, publicHeader } from './public-page';

export const REGISTER_HTML = `${publicHead('Crie sua conta | Pazo')}<body class="${pub.body}">
${publicHeader({ home: '/', link: { href: '/login', label: 'Já tenho conta' } })}
<main class="mx-auto flex w-full max-w-[560px] flex-col gap-4 px-5 pb-16 pt-8 sm:pt-14"><div id="authRoot" class="contents" data-auth-page="register"></div></main>
${PAZO_UI_SCRIPT}<script type="module" src="${assetPath('js/auth-pages.js')}"></script></body></html>`;
