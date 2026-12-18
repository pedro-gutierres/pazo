// Escolha de aparência deste aparelho. Roda também antes da primeira pintura
// (`public/theme-init.ts`), por isso não importa nada.

export type Appearance = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'pazo_appearance';

/** Sem escolha guardada, vale o que está no aparelho da pessoa. */
export function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

export function saveAppearance(appearance: Appearance) {
  try {
    if (appearance === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, appearance);
  } catch {
    /* Sem armazenamento, a escolha vale só até recarregar. */
  }
}

const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

export function paintAppearance(appearance: Appearance) {
  const dark = appearance === 'dark' || (appearance === 'system' && systemDark.matches);
  document.documentElement.classList.toggle('dark', dark);
}

/** Avisa quando o aparelho troca entre claro e escuro com a página aberta. */
export function onSystemAppearanceChange(listener: () => void) {
  systemDark.addEventListener('change', listener);
}
