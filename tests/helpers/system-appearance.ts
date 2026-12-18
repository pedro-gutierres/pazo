/** Simula o claro ou escuro do aparelho; chame antes de carregar os scripts da página. */
export function fakeSystemAppearance(window: any, dark: boolean) {
  const original = window.matchMedia.bind(window);
  const listeners: (() => void)[] = [];
  const query = {
    matches: dark,
    addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
  };
  window.matchMedia = (media: string) =>
    media === '(prefers-color-scheme: dark)' ? query : original(media);
  return {
    change(next: boolean) {
      query.matches = next;
      for (const listener of listeners) listener();
    },
  };
}
