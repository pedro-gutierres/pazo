/**
 * Diz se o painel mostra este elemento, sem olhar a aba ou a janela em volta dele. É o único lugar
 * dos testes que sabe como o painel esconde algo: se a forma de esconder mudar, muda só aqui.
 */
export function isVisible(element: { matches(selector: string): boolean } | null): boolean {
  if (!element) throw new Error('Elemento ausente: confira a busca antes de perguntar se aparece.');
  return !element.matches('[hidden], .hidden, .opacity-0, [data-open="false"]');
}
