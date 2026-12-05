import { reportError } from './report';

// Cada módulo registra seu carregador depois de importar. O roteador declara o import sob demanda.
type ScreenLoader = (options?: unknown) => Promise<void> | void;

const loaders = new Map<string, ScreenLoader>();

export function registerScreen(tab: string, load: ScreenLoader) {
  loaders.set(tab, load);
}

/** Diz se a tela da aba já foi baixada e registrada. */
export function hasScreen(tab: string): boolean {
  return loaders.has(tab);
}

/** Carrega a tela da aba, baixando o módulo dela na primeira vez, se for sob demanda. */
export async function loadScreen(
  tab: string,
  options?: unknown,
  loadModule?: () => Promise<unknown>,
): Promise<void> {
  if (!loaders.has(tab) && loadModule) {
    try {
      await loadModule();
    } catch (error) {
      reportError(`Erro ao baixar a tela ${tab}:`, error);
      return;
    }
  }
  return loaders.get(tab)?.(options);
}
