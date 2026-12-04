/**
 * Telas do painel que se carregam ao abrir a aba. Cada tela registra o próprio carregamento
 * ao ser importada, e o roteador chama pelo nome da aba, sem publicar funções em `window` e
 * sem o núcleo importar as telas.
 */
type ScreenLoader = () => Promise<void> | void;

const loaders = new Map<string, ScreenLoader>();

export function registerScreen(tab: string, load: ScreenLoader) {
  loaders.set(tab, load);
}

/** Carrega a tela da aba, se ela estiver registrada. */
export function loadScreen(tab: string): Promise<void> {
  return Promise.resolve(loaders.get(tab)?.());
}
