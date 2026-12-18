import { assetPath } from './assets';
import { pub } from '../shared/public-classes';
export { pub } from '../shared/public-classes';

// Peças das páginas públicas (login, cadastro, portal da equipe, admin, página inicial e
// páginas legais), com a identidade nova.

export const PUBLIC_HEAD_LINKS = `
  <link rel="icon" type="image/svg+xml" href="/brand/pazo-icon-logo.svg">
  <link rel="stylesheet" href="${assetPath('css/tailwind.css')}">`;

export const publicHead = (title: string, extra = '') =>
  `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${extra}<script src="${assetPath('js/theme-init.js')}"></script>${PUBLIC_HEAD_LINKS}</head>`;

/**
 * Cabeçalho das páginas públicas: logo na cor do texto, nome da equipe quando houver,
 * e um link opcional (ex.: "Criar conta gratuita").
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
  return `<div class="sticky top-0 z-30 border-b border-pz-line [background:color-mix(in_srgb,var(--pz-bg)_90%,transparent)] backdrop-blur"><header class="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 sm:px-8">${brand}<div class="flex shrink-0 items-center gap-1">${link ? `<a href="${link.href}" class="${pub.textButton}">${link.label}</a>` : ''}</div></header></div>`;
}
