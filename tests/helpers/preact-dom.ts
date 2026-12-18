import { Window } from 'happy-dom';

/**
 * Prepara um DOM do happy-dom como global para o Preact renderizar componentes em teste.
 * Chame `cleanup()` ao final para devolver os globais anteriores.
 */
export function preactDom() {
  const window = new Window({ url: 'https://unit.invalid' });
  const scope = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLTextAreaElement',
    'Event',
    'SVGElement',
  ] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, scope[key]]));
  scope.window = window;
  scope.document = window.document;
  scope.Node = window.Node;
  scope.Element = window.Element;
  scope.HTMLElement = window.HTMLElement;
  scope.HTMLInputElement = window.HTMLInputElement;
  scope.HTMLSelectElement = window.HTMLSelectElement;
  scope.HTMLTextAreaElement = window.HTMLTextAreaElement;
  scope.SVGElement = window.SVGElement;
  scope.Event = window.Event;
  const container = window.document.createElement('div');
  window.document.body.appendChild(container);
  return {
    window,
    document: window.document,
    container: container as unknown as Element,
    cleanup() {
      for (const key of keys) scope[key] = previous[key];
      window.close();
    },
  };
}
