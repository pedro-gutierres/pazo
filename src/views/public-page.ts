import { pz } from './inbox/pz-classes';

// Peças das páginas públicas (login, cadastro, portal da equipe, admin, página inicial e
// páginas legais), com a identidade nova.

export const PUBLIC_HEAD_LINKS = `
  <link rel="icon" type="image/svg+xml" href="/brand/pazo-icon-logo.svg">
  <link rel="stylesheet" href="/css/pazo.css?v=96">
  <link rel="stylesheet" href="/css/tailwind.css?v=16">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Onest:wght@400..700&display=swap">`;

export const publicHead = (title: string, extra = '') =>
  `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${extra}<script src="/js/theme-init.js?v=1"></script>${PUBLIC_HEAD_LINKS}</head>`;

const textButton =
  'inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-medium text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

export const pub = {
  body: 'pz-root m-0 min-h-dvh bg-pz-bg font-pz text-pz-ink antialiased',
  main: 'mx-auto flex w-full max-w-[440px] flex-col gap-6 px-5 pb-20 pt-8 sm:pt-14',
  intro: 'flex flex-col gap-2 text-center',
  title: 'm-0 text-[26px] font-semibold leading-tight tracking-tight text-pz-ink sm:text-[28px]',
  lead: 'm-0 text-[15px] leading-relaxed text-pz-muted',
  card: 'flex flex-col gap-4 rounded-2xl border border-pz-line bg-pz-panel p-5 sm:p-6',
  form: 'flex flex-col gap-4',
  field: pz.field,
  control: pz.control,
  readonly: `${pz.control} bg-pz-soft text-pz-muted`,
  code: `${pz.control} text-center font-mono text-lg tracking-[0.4em]`,
  passwordWrap: 'relative',
  password: `${pz.control} pr-24`,
  passwordToggle:
    'absolute right-1.5 top-1/2 inline-flex h-8 -translate-y-1/2 items-center rounded-md px-2.5 text-[13px] font-medium text-pz-muted hover:bg-pz-soft hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent',
  fieldRow: 'flex items-center justify-between gap-3',
  link: 'cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
  primary: `${pz.primary} min-h-11 w-full`,
  /** Botão principal do tamanho do texto (navegação do cadastro). */
  action: `${pz.primary} min-h-11`,
  secondary: `${pz.secondary} min-h-11`,
  textButton,
  error: 'rounded-lg bg-pz-danger-soft p-3 text-[13px] leading-relaxed text-pz-danger',
  success: 'rounded-lg bg-pz-success-soft p-3 text-[13px] leading-relaxed text-pz-success',
  note: 'rounded-lg bg-pz-soft p-3 text-[13px] leading-relaxed text-pz-ink',
  hint: pz.hint,
  back: 'm-0 text-center',
  footer:
    'm-0 text-center text-[13px] text-pz-muted [&_a]:font-medium [&_a]:text-pz-ink [&_a]:underline [&_a]:underline-offset-4',
} as const;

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
  return `<div class="sticky top-0 z-30 border-b border-pz-line [background:color-mix(in_srgb,var(--pz-bg)_90%,transparent)] backdrop-blur"><header class="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-4 py-3 sm:px-8">${brand}<div class="flex shrink-0 items-center gap-1">${PUBLIC_THEME_BUTTON}${link ? `<a href="${link.href}" class="${textButton}">${link.label}</a>` : ''}</div></header></div>`;
}
