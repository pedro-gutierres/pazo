import { type ComponentChild, render } from 'preact';

const mounted = new WeakSet<Element>();

/**
 * Monta uma tela Preact dentro de um contêiner do painel atual.
 * As telas migradas convivem com as antigas até que todas sejam trocadas.
 * Na primeira montagem, o conteúdo vindo do servidor (como "Carregando…") sai: o Preact
 * não remove nós que não criou e eles ficariam abaixo da tela desenhada.
 */
export function mountScreen(container: Element, screen: ComponentChild) {
  container.classList.add('pz-root', 'font-pz', 'text-pz-ink');
  if (!mounted.has(container)) {
    container.replaceChildren();
    mounted.add(container);
  }
  render(screen, container);
  return () => render(null, container);
}
