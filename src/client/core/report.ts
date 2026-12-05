/**
 * Único ponto do painel que escreve no console do navegador: falhas que não viram aviso na tela
 * ficam registradas para diagnóstico. O lint (`noConsole`) proíbe `console` no resto do código.
 */
type Level = 'error' | 'warn' | 'debug';

export function reportError(context: string, detail: unknown, level: Level = 'error') {
  console[level](context, detail);
}
