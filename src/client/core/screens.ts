import { reportError } from './report';

/**
 * Telas do painel que se carregam ao abrir a aba. Cada tela registra o próprio carregamento
 * ao ser importada, e o roteador chama pelo nome da aba, sem publicar funções em `window`.
 *
 * As telas de `lazyScreens` nem são baixadas na abertura do painel: o primeiro `loadScreen` da
 * aba importa o módulo, que se registra, e só então carrega os dados. Fica fora dessa lista a
 * tela que liga ganchos, ouve eventos ou reage a sinais desde o início (Conversas, Agenda,
 * Profissionais, Plano, Ativação, Negócio, Simulador e Suporte).
 */
type ScreenLoader = (options?: unknown) => Promise<void> | void;

const loaders = new Map<string, ScreenLoader>();

const lazyScreens: Record<string, () => Promise<unknown>> = {
  overview: () => import('../overview-page'),
  regras: () => import('../rules-page'),
  'catalogo/produtos': () => import('../catalog-page'),
  'catalogo/servicos': () => import('../catalog-page'),
  crm: () => import('../crm-page'),
  followup: () => import('../followup-page'),
  tracking: () => import('../tracking-page'),
  equipe: () => import('../team-page'),
  account: () => import('../settings-page'),
  'workspace-settings': () => import('../settings-page'),
};

export function registerScreen(tab: string, load: ScreenLoader) {
  loaders.set(tab, load);
}

/** Diz se a tela da aba já foi baixada e registrada. */
export function hasScreen(tab: string): boolean {
  return loaders.has(tab);
}

/** Carrega a tela da aba, baixando o módulo dela na primeira vez, se for sob demanda. */
export async function loadScreen(tab: string, options?: unknown): Promise<void> {
  if (!loaders.has(tab) && lazyScreens[tab]) {
    try {
      await lazyScreens[tab]();
    } catch (error) {
      reportError(`Erro ao baixar a tela ${tab}:`, error);
      return;
    }
  }
  return loaders.get(tab)?.(options);
}
