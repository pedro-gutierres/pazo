import { Window } from 'happy-dom';
import { loadScripts } from './panel-scripts';

/** Quanto o aviso da tela fica aberto (`showToast`, em src/client/core/feedback.ts). */
const TOAST_MS = 3000;

/**
 * Abre uma página do Pazo numa janela do happy-dom: sem navegador, rede, scripts externos nem layout.
 * O aviso da tela não se fecha sozinho: `whenAsyncComplete()` esperaria 3 s de relógio por aviso.
 */
export async function dom(html: string, scripts: string[] = ['public/js/ui.js']) {
  const window = new Window({
    url: 'https://unit.invalid',
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      enableImageFileLoading: false,
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  window.fetch = (async () => {
    throw new Error('Network is disabled in frontend unit tests');
  }) as any;
  completeSideReplies(window);
  window.document.write(
    html
      .replace(/<script\b(?![^>]*type=["']application\/json["'])[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<link\b[^>]*>/gi, ''),
  );
  // The emulator has no layout. Fixed rectangles test popup logic, not visual appearance.
  window.HTMLElement.prototype.getClientRects = () => [new window.DOMRect(30, 30, 220, 40)] as any;
  window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(30, 30, 220, 40);
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const setTimeout = window.setTimeout.bind(window);
  window.setTimeout = ((task: () => void, delay?: number, ...args: unknown[]) =>
    delay === TOAST_MS ? 0 : setTimeout(task, delay, ...args)) as typeof window.setTimeout;
  loadScripts(window, scripts);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await window.happyDOM.whenAsyncComplete();
  return window;
}

/**
 * Listas que o painel busca por conta própria ao abrir uma tela. O teste que trata de outro
 * assunto não precisa respondê-las: recebe a lista vazia, no formato do contrato da rota.
 */
const sideReplies: Record<string, Record<string, unknown>> = {
  '/api/attendance/profiles': { profiles: [] },
  '/api/connections': { connections: [] },
  '/api/workspace/webhooks': { webhooks: [] },
  '/api/workspace/tracking': { connections: [], webhooks: [], deliveries: [] },
};

function completeSideReplies(window: Window) {
  let mock = window.fetch as any;
  Object.defineProperty(window, 'fetch', {
    configurable: true,
    get: () => async (input: any, init?: RequestInit) => {
      const response = await mock(input, init);
      const path = String(input?.url ?? input).split('?')[0]!;
      const side = sideReplies[path];
      if (!side || !response.ok || (init?.method ?? 'GET') !== 'GET') return response;
      return window.Response.json({ ...side, ...(await response.json()) });
    },
    set: (next) => {
      mock = next;
    },
  });
}

export function trigger(window: Window, id: string) {
  return window.document.querySelector(`[data-for="${id}"] .pz-control-trigger`) as any;
}

/**
 * Coleta os avisos da tela como [mensagem, tom], lendo a própria caixa de aviso do painel.
 * O tom segue as cores de `showToast`: 'amber' (aviso), 'rose' (erro) e undefined (concluído).
 * Os avisos chegam no microtask seguinte, como qualquer MutationObserver.
 */
export function watchToasts(window: Window, onToast?: (message: string, tone?: string) => void) {
  const toasts: Array<[string, string | undefined]> = [];
  const box = window.document.getElementById('toastNotification')!;
  const message = window.document.getElementById('toastMsg')!;
  const tones: Record<string, string | undefined> = { warning: 'amber', error: 'rose' };
  new window.MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        const toast: [string, string | undefined] = [
          node.textContent ?? '',
          tones[box.dataset.toastTone ?? ''],
        ];
        toasts.push(toast);
        onToast?.(...toast);
      }
  }).observe(message, { childList: true });
  return toasts;
}

/**
 * Acesso do negócio no formato de /api/onboarding, com os dois canais, para as respostas falsas.
 * As telas importam `loadOnboarding` e desenham a Ativação a cada atualização.
 */
export function workspaceAccess(overrides: Record<string, unknown> = {}) {
  const channel = {
    enabled: false,
    ready: false,
    can_operate: false,
    connected: false,
    requires_catalog: false,
    requires_agenda: false,
    account_label: '',
    blockers: [],
  };
  // O servidor sempre manda o modelo; nos testes ele vem da vertical pedida.
  const presets: Record<string, string> = {
    agenda: 'agenda_services',
    consultive: 'consultive_leads',
    store: 'link_sales',
    orders: 'orders_menu',
  };
  const vertical = typeof overrides.vertical === 'string' ? overrides.vertical : undefined;
  return {
    can_prepare: true,
    can_read_history: false,
    channels: { whatsapp: { ...channel }, instagram: { ...channel } },
    modules: {},
    ...(vertical && presets[vertical] ? { preset_id: presets[vertical] } : {}),
    ...overrides,
  };
}
