import { render, type VNode } from 'preact';

/**
 * Monta uma tela Preact dentro de um contêiner do painel atual.
 * As telas migradas convivem com as antigas até que todas sejam trocadas.
 */
export function mountScreen(container: Element, screen: VNode) {
  container.classList.add('pz-root', 'font-pz', 'text-pz-ink');
  render(screen, container);
  return () => render(null, container);
}
