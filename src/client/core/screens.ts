/**
 * Telas do painel que se carregam ao abrir a aba. Cada tela registra o próprio carregamento
 * ao ser importada, e o roteador chama pelo nome da aba, sem publicar funções em `window` e
 * sem o núcleo importar as telas.
 */
type ScreenLoader = (options?: unknown) => Promise<void> | void;

const loaders = new Map<string, ScreenLoader>();

export function registerScreen(tab: string, load: ScreenLoader) {
  loaders.set(tab, load);
}

export function hasScreen(tab: string): boolean {
  return loaders.has(tab);
}

/** Carrega a tela da aba, se ela estiver registrada. */
export function loadScreen(tab: string, options?: unknown): Promise<void> {
  return Promise.resolve(loaders.get(tab)?.(options));
}
