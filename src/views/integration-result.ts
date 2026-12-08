import { PAZO_UI_SCRIPT } from './brand';
import { pub, publicHead, publicHeader } from './public-page';

/** Login de uma conexão que não pôde ser concluído (link vencido, usado ou de outra pessoa). */
export function integrationConnectErrorHtml(): string {
  return `${publicHead('Não deu para conectar | Pazo')}
<body class="${pub.body}">
${publicHeader({ home: '/' })}
<main class="${pub.main}">
  <div class="${pub.intro}">
    <h1 class="${pub.title}">Não deu para conectar</h1>
    <p class="${pub.lead}">Volte para Conexões e tente de novo.</p>
  </div>
  <section class="${pub.card} items-center text-center">
    <a href="/" class="${pub.action}">Voltar para o Pazo</a>
  </section>
</main>
${PAZO_UI_SCRIPT}</body></html>`;
}
