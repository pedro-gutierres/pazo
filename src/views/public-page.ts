import { assetPath } from './assets';
import { pz } from '../shared/pz-classes';
import { pub } from '../shared/public-classes';
export { pub } from '../shared/public-classes';

// Peças das páginas públicas (login, cadastro, portal da equipe, admin, página inicial e
// páginas legais), com a identidade nova.

export const PUBLIC_HEAD_LINKS = `
  <link rel="icon" type="image/svg+xml" href="/brand/pazo-icon-logo.svg">
  <link rel="stylesheet" href="${assetPath('css/tailwind.css')}">`;

export const publicHead = (title: string, extra = '') =>
  `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${extra}<script src="${assetPath('js/theme-init.js')}"></script>${PUBLIC_HEAD_LINKS}</head>`;

export const PUBLIC_THEME_BUTTON =
  `<button type="button" id="publicThemeToggle" class="${pz.iconButton} border-transparent" aria-label="Alternar tema claro e escuro" aria-pressed="false" title="Alternar tema">` +
  `<svg class="[display:none] dark:[display:block]" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>` +
  `<svg class="block dark:[display:none]" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>` +
  `</button>`;

/**
 * Cabeçalho das páginas públicas: logo na cor do texto, nome da equipe quando houver,
 * botão de tema e um link opcional (ex.: "Criar conta gratuita").
 */
export function publicHeader({
  home,
  teamName,
  link,
}: {
  /** Endereço da logo; sem ele, a logo não é link (portal da equipe). */
  home?: string;
  /** Nome da equipe já escapado. */
  teamName?: string;
  link?: { href: string; label: string };
}) {
  const logo = `<span class="pz-logo-mark" aria-hidden="true"></span><span class="pz-logo-name" aria-hidden="true"></span>`;
  const brand = home
    ? `<a href="${home}" class="flex items-center gap-2.5 text-pz-ink" aria-label="Pazo, início">${logo}</a>`
    : `<div class="flex min-w-0 items-center gap-2.5 text-pz-ink"><span class="sr-only">Pazo</span>${logo}${teamName ? `<span class="text-pz-muted" aria-hidden="true">·</span><span class="truncate text-sm font-semibold">${teamName}</span>` : ''}</div>`;
  return `<div class="sticky top-0 z-30 border-b border-pz-line [background:color-mix(in_srgb,var(--pz-bg)_90%,transparent)] backdrop-blur"><header class="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 sm:px-8">${brand}<div class="flex shrink-0 items-center gap-1">${PUBLIC_THEME_BUTTON}${link ? `<a href="${link.href}" class="${pub.textButton}">${link.label}</a>` : ''}</div></header></div>`;
}
