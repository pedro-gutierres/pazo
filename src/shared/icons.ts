// Ícones de linha da identidade nova, em SVG puro para o HTML do servidor e o painel.
// As telas em Preact usam src/client/components/icons.tsx; este módulo serve a moldura
// do painel (menu lateral, cabeçalho e menu da conta), que nasce no servidor.

/** Traçados das marcas, compartilhados com os componentes em Preact. */
export const brandPaths = {
  whatsapp: {
    viewBox: '0 0 32 32',
    paths: [
      'M26.576 5.363c-2.69-2.69-6.406-4.354-10.511-4.354-8.209 0-14.865 6.655-14.865 14.865 0 2.732 0.737 5.291 2.022 7.491l-0.038-0.070-2.109 7.702 7.879-2.067c2.051 1.139 4.498 1.809 7.102 1.809h0.006c8.209-0.003 14.862-6.659 14.862-14.868 0-4.103-1.662-7.817-4.349-10.507l0 0zM16.062 28.228h-0.005c-0 0-0.001 0-0.001 0-2.319 0-4.489-0.64-6.342-1.753l0.056 0.031-0.451-0.267-4.675 1.227 1.247-4.559-0.294-0.467c-1.185-1.862-1.889-4.131-1.889-6.565 0-6.822 5.531-12.353 12.353-12.353s12.353 5.531 12.353 12.353c0 6.822-5.53 12.353-12.353 12.353h-0zM22.838 18.977c-0.371-0.186-2.197-1.083-2.537-1.208-0.341-0.124-0.589-0.185-0.837 0.187-0.246 0.371-0.958 1.207-1.175 1.455-0.216 0.249-0.434 0.279-0.805 0.094-1.15-0.466-2.138-1.087-2.997-1.852l0.010 0.009c-0.799-0.74-1.484-1.587-2.037-2.521l-0.028-0.052c-0.216-0.371-0.023-0.572 0.162-0.757 0.167-0.166 0.372-0.434 0.557-0.65 0.146-0.179 0.271-0.384 0.366-0.604l0.006-0.017c0.043-0.087 0.068-0.188 0.068-0.296 0-0.131-0.037-0.253-0.101-0.357l0.002 0.003c-0.094-0.186-0.836-2.014-1.145-2.758-0.302-0.724-0.609-0.625-0.836-0.637-0.216-0.010-0.464-0.012-0.712-0.012-0.395 0.010-0.746 0.188-0.988 0.463l-0.001 0.002c-0.802 0.761-1.3 1.834-1.3 3.023 0 0.026 0 0.053 0.001 0.079l-0-0.004c0.131 1.467 0.681 2.784 1.527 3.857l-0.012-0.015c1.604 2.379 3.742 4.282 6.251 5.564l0.094 0.043c0.548 0.248 1.25 0.513 1.968 0.74l0.149 0.041c0.442 0.14 0.951 0.221 1.479 0.221 0.303 0 0.601-0.027 0.889-0.078l-0.031 0.004c1.069-0.223 1.956-0.868 2.497-1.749l0.009-0.017c0.165-0.366 0.261-0.793 0.261-1.242 0-0.185-0.016-0.366-0.047-0.542l0.003 0.019c-0.092-0.155-0.34-0.247-0.712-0.434z',
    ],
  },
  instagram: {
    viewBox: '0 0 48 48',
    paths: [
      'M24,7.6h8.1a10.8,10.8,0,0,1,3.7.7,6.7,6.7,0,0,1,3.8,3.8,10.8,10.8,0,0,1,.7,3.7c.1,2.1.1,2.8.1,8.1s0,6-.1,8.1a10.8,10.8,0,0,1-.7,3.7,6.7,6.7,0,0,1-3.8,3.8,10.8,10.8,0,0,1-3.7.7H15.9a10.8,10.8,0,0,1-3.7-.7,6.7,6.7,0,0,1-3.8-3.8,10.8,10.8,0,0,1-.7-3.7c-.1-2.1-.1-2.8-.1-8.1s0-6,.1-8.1a10.8,10.8,0,0,1,.7-3.7,6.7,6.7,0,0,1,3.8-3.8,10.8,10.8,0,0,1,3.7-.7H24M24,4H15.8a17.9,17.9,0,0,0-4.9.9A10,10,0,0,0,7.4,7.4a8.5,8.5,0,0,0-2.3,3.5,14.5,14.5,0,0,0-1,4.9C4,17.9,4,18.6,4,24s0,6.1.1,8.2a14.5,14.5,0,0,0,1,4.9,8.5,8.5,0,0,0,2.3,3.5,8.5,8.5,0,0,0,3.5,2.3,14.5,14.5,0,0,0,4.9,1H32.2a14.5,14.5,0,0,0,4.9-1,8.5,8.5,0,0,0,3.5-2.3A10,10,0,0,0,43,37.1a17.9,17.9,0,0,0,.9-4.9c.1-2.1.1-2.8.1-8.2s0-6.1-.1-8.2a17.9,17.9,0,0,0-.9-4.9,10,10,0,0,0-2.4-3.5A10,10,0,0,0,37.1,5a17.9,17.9,0,0,0-4.9-.9H24',
      'M24,13.7A10.3,10.3,0,1,0,34.3,24,10.3,10.3,0,0,0,24,13.7m0,17A6.7,6.7,0,1,1,30.7,24,6.7,6.7,0,0,1,24,30.7',
      'M37.1,13.3a2.4,2.4,0,1,1-2.4-2.4,2.4,2.4,0,0,1,2.4,2.4',
    ],
  },
} as const;

export const lineIcons = {
  overview: [
    {
      tag: 'rect',
      attrs: { x: '4', y: '4', width: '6.5', height: '6.5', rx: '1.5' },
    },
    {
      tag: 'rect',
      attrs: { x: '13.5', y: '4', width: '6.5', height: '6.5', rx: '1.5' },
    },
    {
      tag: 'rect',
      attrs: { x: '4', y: '13.5', width: '6.5', height: '6.5', rx: '1.5' },
    },
    {
      tag: 'rect',
      attrs: { x: '13.5', y: '13.5', width: '6.5', height: '6.5', rx: '1.5' },
    },
  ],
  team: [
    { tag: 'circle', attrs: { cx: '9', cy: '8.5', r: '3.2' } },
    { tag: 'path', attrs: { d: 'M3.5 19.5a5.5 5.5 0 0111 0' } },
    {
      tag: 'path',
      attrs: { d: 'M15.5 5.6a3.2 3.2 0 010 5.8M17.5 14.3a5.5 5.5 0 013 5.2' },
    },
  ],
  check: [{ tag: 'path', attrs: { d: 'M5.5 12.5l4.2 4.2 8.8-9.2' } }],
  'circle-check': [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
    { tag: 'path', attrs: { d: 'm8 12 2.5 2.5L16 9' } },
  ],
  'circle-alert': [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
    { tag: 'path', attrs: { d: 'M12 7.5v5M12 16h.01' } },
  ],
  spinner: [{ tag: 'path', attrs: { d: 'M12 3a9 9 0 1 1-9 9' } }],
  close: [{ tag: 'path', attrs: { d: 'M6.5 6.5l11 11M17.5 6.5l-11 11' } }],
  minus: [{ tag: 'path', attrs: { d: 'M6.5 12h11' } }],
  'arrow-left': [{ tag: 'path', attrs: { d: 'M19 12H5.5M11 6l-6 6 6 6' } }],
  plus: [{ tag: 'path', attrs: { d: 'M12 5.5v13M5.5 12h13' } }],
  chat: [
    {
      tag: 'path',
      attrs: {
        d: 'M4.5 6.5a2 2 0 012-2h9a2 2 0 012 2v6a2 2 0 01-2 2H10l-3.5 3v-3h0a2 2 0 01-2-2v-6z',
      },
    },
    {
      tag: 'path',
      attrs: { d: 'M17.5 9h.5a2 2 0 012 2v5.5a2 2 0 01-2 2h-.5v2.5l-3-2.5h-3' },
    },
  ],
  funnel: [{ tag: 'path', attrs: { d: 'M4 5h16l-6.2 7.4v5.4l-3.6 1.7v-7.1L4 5z' } }],
  tooth: [
    {
      tag: 'path',
      attrs: {
        d: 'M8 3.5c-2.5 0-4 1.9-4 4.4 0 2.2.9 3.6 1.5 5.3.6 1.8.8 7.3 2.5 7.3 1.6 0 1.6-4.5 4-4.5s2.4 4.5 4 4.5c1.7 0 1.9-5.5 2.5-7.3.6-1.7 1.5-3.1 1.5-5.3 0-2.5-1.5-4.4-4-4.4-1.7 0-2.5.9-4 .9s-2.3-.9-4-.9z',
      },
    },
  ],
  scissors: [
    { tag: 'circle', attrs: { cx: '6.5', cy: '6.5', r: '2.5' } },
    { tag: 'circle', attrs: { cx: '6.5', cy: '17.5', r: '2.5' } },
    { tag: 'path', attrs: { d: 'M8.6 8l11.4 10M8.6 16L20 6' } },
  ],
  sparkle: [
    {
      tag: 'path',
      attrs: {
        d: 'M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2-5.2-1.8 5.2-1.8z',
      },
    },
    {
      tag: 'path',
      attrs: {
        d: 'M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z',
      },
    },
  ],
  calendar: [
    {
      tag: 'rect',
      attrs: { x: '4', y: '5.5', width: '16', height: '14.5', rx: '2' },
    },
    { tag: 'path', attrs: { d: 'M4 10h16M8.5 3.5v4M15.5 3.5v4' } },
  ],
  followup: [
    { tag: 'path', attrs: { d: 'M4.6 12a7.4 7.4 0 102.2-5.3' } },
    { tag: 'path', attrs: { d: 'M4 4.5v3.8h3.8' } },
    { tag: 'path', attrs: { d: 'M12 8.3V12l2.6 1.8' } },
  ],
  rules: [
    { tag: 'path', attrs: { d: 'M5 7h8.5M17.5 7H19M5 17h1.5M10.5 17H19' } },
    { tag: 'circle', attrs: { cx: '15.5', cy: '7', r: '2' } },
    { tag: 'circle', attrs: { cx: '8.5', cy: '17', r: '2' } },
    { tag: 'path', attrs: { d: 'M5 12h4.5M13.5 12H19' } },
    { tag: 'circle', attrs: { cx: '11.5', cy: '12', r: '2' } },
  ],
  power: [
    { tag: 'path', attrs: { d: 'M12 3.8v7.4' } },
    { tag: 'path', attrs: { d: 'M7.4 6.4a7 7 0 109.2 0' } },
  ],
  tag: [
    {
      tag: 'path',
      attrs: {
        d: 'M4 4h7.2l8.5 8.5a1.7 1.7 0 010 2.4l-4.8 4.8a1.7 1.7 0 01-2.4 0L4 11.2V4z',
      },
    },
    { tag: 'circle', attrs: { cx: '8.3', cy: '8.3', r: '1.3' } },
  ],
  chart: [
    { tag: 'path', attrs: { d: 'M4 19.5h16' } },
    { tag: 'path', attrs: { d: 'M5.5 15.5l4.3-4.6 3.5 3 5.2-6.4' } },
    { tag: 'path', attrs: { d: 'M15 7.5h3.5V11' } },
  ],
  settings: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } },
    {
      tag: 'path',
      attrs: {
        d: 'M12 3.5l1.3 2.3 2.6-.6.5 2.6 2.4 1.1-1 2.4 1 2.4-2.4 1.1-.5 2.6-2.6-.6L12 20.5l-1.3-2.3-2.6.6-.5-2.6-2.4-1.1 1-2.4-1-2.4 2.4-1.1.5-2.6 2.6.6L12 3.5z',
      },
    },
  ],
  alert: [
    {
      tag: 'path',
      attrs: {
        d: 'M10.3 4.3L2.9 17.5a2 2 0 001.7 3h14.8a2 2 0 001.7-3L13.7 4.3a2 2 0 00-3.4 0z',
      },
    },
    { tag: 'path', attrs: { d: 'M12 9.5v4M12 17h.01' } },
  ],
  menu: [{ tag: 'path', attrs: { d: 'M4.5 7h15M4.5 12h15M4.5 17h15' } }],
  more: [{ tag: 'path', attrs: { d: 'M6 12h.01M12 12h.01M18 12h.01', 'stroke-width': '2.6' } }],
  user: [
    { tag: 'circle', attrs: { cx: '12', cy: '8.5', r: '3.7' } },
    { tag: 'path', attrs: { d: 'M5 20a7 7 0 0114 0' } },
  ],
  card: [
    {
      tag: 'rect',
      attrs: { x: '3.5', y: '5.5', width: '17', height: '13', rx: '2' },
    },
    { tag: 'path', attrs: { d: 'M3.5 10h17M7 15h3' } },
  ],
  moon: [
    {
      tag: 'path',
      attrs: { d: 'M19.5 14.3A7.8 7.8 0 019.7 4.5a7.8 7.8 0 109.8 9.8z' },
    },
  ],
  sun: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3.8' } },
    {
      tag: 'path',
      attrs: {
        d: 'M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4',
      },
    },
  ],
  monitor: [
    { tag: 'rect', attrs: { x: '3.5', y: '4.5', width: '17', height: '11.5', rx: '2' } },
    { tag: 'path', attrs: { d: 'M12 16v3.5M8.5 19.5h7' } },
  ],
  logout: [
    { tag: 'path', attrs: { d: 'M14.5 4.5h3a2 2 0 012 2v11a2 2 0 01-2 2h-3' } },
    { tag: 'path', attrs: { d: 'M10 8l-4 4 4 4M6 12h9.5' } },
  ],
  bell: [
    {
      tag: 'path',
      attrs: { d: 'M6.5 16.5V11a5.5 5.5 0 0111 0v5.5l1.5 2H5l1.5-2z' },
    },
    { tag: 'path', attrs: { d: 'M10 20.5a2.2 2.2 0 004 0' } },
  ],
  search: [
    { tag: 'circle', attrs: { cx: '11', cy: '11', r: '6.5' } },
    { tag: 'path', attrs: { d: 'M20 20l-4.4-4.4' } },
  ],
  paperclip: [
    {
      tag: 'path',
      attrs: {
        d: 'M20.5 11.5l-8.1 8.1a5 5 0 01-7.1-7.1l8.5-8.5a3.3 3.3 0 014.7 4.7l-8.5 8.5a1.7 1.7 0 01-2.4-2.4l7.8-7.8',
      },
    },
  ],
  send: [{ tag: 'path', attrs: { d: 'M4 12l16-8-6 16-2.5-6.5L4 12z' } }],
  trash: [
    {
      tag: 'path',
      attrs: {
        d: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.2a1.5 1.5 0 001.5 1.3h6.4a1.5 1.5 0 001.5-1.3L17.5 7M10 11v6M14 11v6',
      },
    },
  ],
  pause: [{ tag: 'path', attrs: { d: 'M8.5 5.5v13M15.5 5.5v13' } }],
  play: [{ tag: 'path', attrs: { d: 'M8 5.5v13l10.5-6.5L8 5.5z' } }],
  link: [
    {
      tag: 'path',
      attrs: { d: 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1.1 1.1' },
    },
    {
      tag: 'path',
      attrs: { d: 'M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1.1-1.1' },
    },
  ],
  home: [
    { tag: 'path', attrs: { d: 'M4 11.5L12 4.5l8 7V20H4v-8.5z' } },
    { tag: 'path', attrs: { d: 'M9.5 20v-5.5h5V20' } },
  ],
  phone: [
    {
      tag: 'rect',
      attrs: { x: '7', y: '3', width: '10', height: '18', rx: '2' },
    },
    { tag: 'path', attrs: { d: 'M11 18h2' } },
  ],
  bag: [
    { tag: 'path', attrs: { d: 'M6 8h12l1 12H5L6 8z' } },
    { tag: 'path', attrs: { d: 'M9 8V6a3 3 0 016 0v2' } },
  ],
  receipt: [
    {
      tag: 'path',
      attrs: { d: 'M6 3.5h12v17l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3v-17z' },
    },
    { tag: 'path', attrs: { d: 'M9 8h6M9 11.5h6M9 15h3.5' } },
  ],
  printer: [
    { tag: 'path', attrs: { d: 'M7 8V4.5h10V8' } },
    {
      tag: 'rect',
      attrs: { x: '4', y: '8', width: '16', height: '8', rx: '2' },
    },
    { tag: 'path', attrs: { d: 'M7 14h10v5.5H7V14z' } },
  ],
  volume: [
    { tag: 'path', attrs: { d: 'M5 9.5h3.5L13 5.5v13l-4.5-4H5v-5z' } },
    {
      tag: 'path',
      attrs: { d: 'M16.5 9a4 4 0 010 6M19 6.8a7.2 7.2 0 010 10.4' },
    },
  ],
} as const;

export function isBrandIcon(name: IconName): name is keyof typeof brandPaths {
  return name === 'whatsapp' || name === 'instagram';
}

export type IconName = keyof typeof lineIcons | keyof typeof brandPaths;

/** SVG de um ícone, com `data-icon` para estilos e testes. O tamanho vem do CSS. */
export function icon(name: IconName, className = ''): string {
  const classAttr = className ? ` class="${className}"` : '';
  if (isBrandIcon(name)) {
    const brand = brandPaths[name];
    return `<svg${classAttr} data-icon="${name}" viewBox="${brand.viewBox}" fill="currentColor" aria-hidden="true">${brand.paths.map((d) => `<path d="${d}"/>`).join('')}</svg>`;
  }
  const content = lineIcons[name]
    .map(
      ({ tag, attrs }) =>
        `<${tag} ${Object.entries(attrs)
          .map(([key, value]) => `${key}="${value}"`)
          .join(' ')}/>`,
    )
    .join('');
  return `<svg${classAttr} data-icon="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`;
}
