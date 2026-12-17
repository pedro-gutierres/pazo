import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Catraca das Fases 4 e 5: o frontend deixa de conversar por globais em `window`, por
// `dashboardState` e por buscas no DOM, e não volta às classes do CSS antigo (`pazo-*`, que
// saiu na Fase 5). Os números só podem cair. Ao migrar uma tela, baixe o
// máximo no mesmo commit; o teste também falha quando a contagem fica abaixo do máximo, para a
// folga não ser reaproveitada depois.
const MAX = {
  windowAssignments: 0,
  dashboardState: 0,
  domQueries: 43,
  oldCssClasses: 0,
};

const PATTERNS: Record<keyof typeof MAX, RegExp> = {
  // Object.assign(window, …), Object.defineProperty(window, …), window.x = …,
  // (window as …).x = … e window[…] = … / (window as …)[…] = …
  windowAssignments:
    /Object\.(?:assign|defineProperty|defineProperties)\(\s*window\b|(?:\bwindow|\(\s*window\s+as\s+[^)]+\))(?:\.\w+|\[[^\]]+\])\s*=(?![=>])/g,
  dashboardState: /\bdashboardState\b/g,
  domQueries: /\b(?:getElementById|querySelector|querySelectorAll)\(/g,
  // Classe `pazo-…`; ficam de fora o atributo `data-pazo-*`, os caminhos `/brand/pazo-…` e os
  // ids preservados (`pazo-context`, `pazo-auth-context`, `pazo-popup-N`, `pazo-field-error-N`).
  oldCssClasses: /(?<![\w/-])pazo-(?!auth-context\b|context\b|popup-|field-error-)/g,
};

// Onde cada contagem procura: as classes antigas também valem para o HTML do servidor.
const SCOPE: Partial<Record<keyof typeof MAX, string[]>> = {
  oldCssClasses: ['src/client', 'src/views'],
};

function clientFiles(dir = 'src/client'): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return clientFiles(full);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [full] : [];
  });
}

function count(pattern: RegExp, dirs = ['src/client']) {
  const perFile = dirs
    .flatMap((dir) => clientFiles(dir))
    .map((file) => ({ file, total: fs.readFileSync(file, 'utf8').match(pattern)?.length ?? 0 }))
    .filter(({ total }) => total > 0)
    .sort((a, b) => b.total - a.total);
  return { total: perFile.reduce((sum, { total }) => sum + total, 0), perFile };
}

for (const key of Object.keys(MAX) as (keyof typeof MAX)[]) {
  test(`Catraca do frontend: ${key} não passa de ${MAX[key]}`, () => {
    const { total, perFile } = count(PATTERNS[key], SCOPE[key]);
    const top = perFile
      .slice(0, 8)
      .map(({ file, total }) => `${file}: ${total}`)
      .join('\n  ');
    assert.ok(
      total <= MAX[key],
      `${key} subiu para ${total} (máximo ${MAX[key]}). Maiores:\n  ${top}`,
    );
    assert.equal(
      total,
      MAX[key],
      `${key} caiu para ${total}: baixe MAX.${key} para ${total} neste mesmo commit.`,
    );
  });
}

test('Catraca do frontend separa classes antigas de ids, atributos e caminhos preservados', () => {
  for (const sample of ['class="pazo-card"', "'.pazo-nav-item'", 'pazo-popover pazo-picker'])
    assert.ok(sample.match(PATTERNS.oldCssClasses), sample);
  for (const kept of [
    'data-pazo-help',
    '/brand/pazo-icon-logo.svg',
    "getElementById('pazo-context')",
    'id="pazo-auth-context"',
    "'pazo-popup-' + n",
    "'pazo-field-error-' + n",
  ])
    assert.equal(kept.match(PATTERNS.oldCssClasses), null, kept);
});

test('Catraca do frontend reconhece todas as formas de publicar em window', () => {
  const samples = [
    'Object.assign(window, { a });',
    "Object.defineProperty(window, 'b', {});",
    'window.c = 1;',
    '(window as any).d = 2;',
    "window['e'] = 3;",
    '(window as unknown as Record<string, unknown>)[key] = value;',
  ];
  for (const sample of samples)
    assert.equal(sample.match(PATTERNS.windowAssignments)?.length, 1, sample);
  for (const ignored of ['if (window.f === 1) {}', 'const g = window.h;', 'window.i => 1'])
    assert.equal(ignored.match(PATTERNS.windowAssignments), null, ignored);
});

// O painel fala com a API por `callApi` (`core/api-client.ts`), que recebe a rota declarada no
// `*-contract.ts` do domínio: endereço, corpo e resposta vêm de lá, e o cabeçalho de proteção
// (CSRF) e o do negócio ativo vão junto. As páginas de script clássico (admin e landing) são
// compiladas fora do painel e mandam o cabeçalho por conta própria.
const PUBLIC_PAGES = ['public/admin-page.ts', 'public/landing-page.ts'];
const OUTSIDE_CONTRACT: [label: string, pattern: RegExp, allowed: string[]][] = [
  [
    'fetch do navegador',
    /(?<![\w.$])fetch\(|\b(?:window|globalThis|self)\.fetch\b/,
    [...PUBLIC_PAGES, 'core/fetch.ts'],
  ],
  ['apiFetch', /\bapiFetch\b/, ['core/fetch.ts', 'core/api-client.ts']],
  ['endereço da API escrito à mão', /['"`]\/api\b/, [...PUBLIC_PAGES, 'core/fetch.ts']],
];

for (const [label, pattern, allowed] of OUTSIDE_CONTRACT)
  test(`O painel chama a API só pelo contrato de rotas: ${label}`, () => {
    const skipped = new Set(allowed.map((file) => path.join('src/client', file)));
    const hits = clientFiles()
      .filter((file) => !skipped.has(file))
      .flatMap((file) =>
        fs
          .readFileSync(file, 'utf8')
          .split('\n')
          .flatMap((line, index) => (pattern.test(line) ? [`${file}:${index + 1}`] : [])),
      );
    assert.deepEqual(
      hits,
      [],
      'Declare a rota com defineRoute no contrato do domínio e chame com callApi.',
    );
  });

test('Nenhuma tela do painel usa endereço com #: só dashboard-location lê os antigos', () => {
  const reader = path.join('src/client', 'core/dashboard-location.ts');
  const hits = clientFiles()
    .filter((file) => file !== reader)
    .filter((file) =>
      /\blocation\.hash\b|\bhashchange\b|href=\{?["'`]#/.test(fs.readFileSync(file, 'utf8')),
    );
  assert.deepEqual(hits, [], 'Monte o link com dashboardHref, workspacePath ou accountPath.');
});

test('Páginas públicas que mudam dados mandam o cabeçalho CSRF por conta própria', () => {
  for (const file of ['src/client/public/admin-page.ts']) {
    const code = fs.readFileSync(file, 'utf8');
    for (const call of code.matchAll(
      /fetch\(([^;]*?method: '(?:POST|PATCH|PUT|DELETE)'[^;]*?)\)/gs,
    ))
      assert.match(call[1], /'X-Requested-With': 'Pazo'/, `${file}: ${call[1].slice(0, 80)}`);
  }
});

// Catraca de voz da interface (Marco 2 / contrato 4B): nenhuma palavra técnica proibida pode
// aparecer em texto visível ao dono em `src/client/` e `src/views/`. Exceções previstas no
// contrato: `regra` no editor e vínculo de regras do Consultivo, e `webhook` em Conexões → Avançado.
const MAX_FORBIDDEN_UI_WORDS = 0;

const UI_VOICE_SKIP_FILES = new Set([
  'src/views/admin.ts',
  'src/client/public/admin-page.ts',
  'src/views/legal.ts',
  'src/views/assets.ts',
]);

const REGRA_ALLOWED_PREFIXES = [
  'src/client/rules/',
  'src/client/attendance/attendance-screen.tsx',
  'src/client/attendance/attendance-channel-form.ts',
  'src/client/onboarding/onboarding-page.ts',
  'src/client/simulation/',
];

const WEBHOOK_ALLOWED_FILES = new Set([
  'src/client/channels/connections-screen.tsx',
  'src/client/channels/connections-webhooks.ts',
  'src/client/tracking/tracking-lists.tsx',
]);

const FORBIDDEN_UI_TERMS: [label: string, pattern: RegExp][] = [
  ['vertical', /\bvertica(?:l|is)\b/i],
  ['módulo', /\bm[oó]dulos?\b/i],
  ['complemento', /\bcomplementos?\b/i],
  ['núcleo', /\bn[uú]cleos?\b/i],
  ['registro', /\bregistros?\b/i],
  ['workspace', /\bworkspaces?\b/i],
  ['tenant', /\btenants?\b/i],
  ['objetivo', /\bobjetivos?\b/i],
  ['regra', /\bregras?\b/i],
  ['fluxo', /\bfluxos?\b/i],
  ['gatilho', /\bgatilhos?\b/i],
  ['webhook', /\bwebhooks?\b/i],
  ['API', /\bapis?\b/i],
  ['token', /\btokens?\b/i],
  ['sincronizar', /\bsincroniz(?:a(?:r|ndo|do|da|dos|das|m|mos|[cç][aã]o)|e|ou)?\b/i],
  ['configuração salva', /\bconfigura[cç](?:[aã]o|ões)\s+salvas?\b/i],
  ['backend', /\bbackend\b/i],
  ['prompt', /\bprompts?\b/i],
  ['vaga', /\bvagas?\b/i],
  ['titular', /\btitular(?:es)?\b/i],
  ['portal', /\bporta(?:l|is)\b/i],
  ['cota', /\bcotas?\b/i],
  ['subdomínio', /\bsubdom[ií]nios?\b/i],
  ['revogar', /\brevog(?:ar|ado|ada|ados|adas|ou|ue)\b/i],
  ['coexistência', /\bcoexist[eê]ncia\b/i],
];

// `vaga` como horário livre na agenda é palavra do dono; como limite do plano, não.
const VAGA_ALLOWED_FILES = new Set([
  'src/client/business/business-operation-section.tsx',
  'src/views/landing.ts',
]);

// Termo de conselho profissional na área da saúde (CRM, CRO, CRP), não jargão técnico de sistema.
const HEALTH_COUNCIL_REGISTRATION =
  /\b(?:registro profissional|número do registro|registro no conselho)\b/i;

function findForbiddenUiWords(code: string, file: string) {
  const cleaned = code.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
  const lines = cleaned.split('\n');
  const isMarkupFile = file.endsWith('.tsx') || file.startsWith('src/views/');
  const hits: { at: string; term: string; snippet: string }[] = [];

  const checkText = (text: string, lineNumber: number) => {
    for (const [term, pattern] of FORBIDDEN_UI_TERMS) {
      if (!pattern.test(text)) continue;
      if (term === 'regra' && REGRA_ALLOWED_PREFIXES.some((prefix) => file.startsWith(prefix)))
        continue;
      if (term === 'webhook' && WEBHOOK_ALLOWED_FILES.has(file)) continue;
      if (term === 'vaga' && VAGA_ALLOWED_FILES.has(file)) continue;
      if (term === 'registro' && HEALTH_COUNCIL_REGISTRATION.test(text)) continue;
      hits.push({ at: `${file}:${lineNumber}`, term, snippet: text.trim().slice(0, 80) });
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/(?<!:)\/\/.*$/, '');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('import ') || trimmed.startsWith('export type ')) continue;

    for (const match of line.matchAll(/(?<!\w)(['"`])((?:\\.|(?!\1).)*)\1/g)) {
      const raw = match[2];
      const before = line.slice(0, match.index ?? 0).trimEnd();
      if (/^(?:\/|#|\.|https?:|X-|data-|aria-|pz-)/.test(raw)) continue;
      if (
        /(?:class|className|inputClass|id|name|for|htmlFor|href|src|type|action|key|value|data-[\w-]+)\s*=\s*$/.test(
          before,
        )
      )
        continue;
      if (/(?:===|!==|case|typeof)\s*$/.test(before)) continue;
      const staticText = match[1] === '`' ? raw.replace(/\$\{[^}]*\}/g, ' ') : raw;
      if (/^[a-z0-9_.:/-]+$/.test(staticText) && !/[áéíóúâêôãõç]/i.test(staticText)) continue;
      checkText(staticText, i + 1);
    }
  }

  if (isMarkupFile) {
    const withoutLineComments = cleaned.replace(/(?<!:)\/\/.*$/gm, '');
    for (const match of withoutLineComments.matchAll(/(?<![=-])>([^<>{}`]+)</g)) {
      const text = match[1].replace(/\s+/g, ' ').trim();
      if (!text || /(?:=>|\bconst\b|\blet\b|\breturn\b|\bfunction\b|;|\|\||&&)/.test(text))
        continue;
      const lineNumber = withoutLineComments.slice(0, match.index ?? 0).split('\n').length;
      checkText(text, lineNumber);
    }
  }
  return hits;
}

test(`Catraca do frontend: forbiddenUiWords não passa de ${MAX_FORBIDDEN_UI_WORDS}`, () => {
  const hits = ['src/client', 'src/views']
    .flatMap((dir) => clientFiles(dir))
    .filter((file) => !UI_VOICE_SKIP_FILES.has(file))
    .flatMap((file) => findForbiddenUiWords(fs.readFileSync(file, 'utf8'), file));
  assert.ok(
    hits.length <= MAX_FORBIDDEN_UI_WORDS,
    `forbiddenUiWords subiu para ${hits.length} (máximo ${MAX_FORBIDDEN_UI_WORDS}):\n  ${hits
      .slice(0, 12)
      .map((hit) => `${hit.at} [${hit.term}] ${hit.snippet}`)
      .join('\n  ')}`,
  );
  assert.equal(
    hits.length,
    MAX_FORBIDDEN_UI_WORDS,
    `forbiddenUiWords caiu para ${hits.length}: baixe MAX_FORBIDDEN_UI_WORDS neste mesmo commit.`,
  );
});

test('Catraca de voz da interface detecta jargão técnico e ignora código e exceções', () => {
  assert.equal(
    findForbiddenUiWords("showToast('Configurações salvas.');", 'src/client/x.ts').length,
    1,
  );
  assert.equal(findForbiddenUiWords('<p>API Oficial da Meta</p>', 'src/client/x.tsx').length, 1);
  assert.equal(
    findForbiddenUiWords("const title = 'Novo workspace';", 'src/client/x.ts').length,
    1,
  );
  assert.equal(
    findForbiddenUiWords(
      "apiFetch('/api/catalog', { headers: { 'X-Workspace-Slug': s } });",
      'src/client/x.ts',
    ).length,
    0,
  );
  assert.equal(
    findForbiddenUiWords("label='Registro profissional (CRM/CRO)'", 'src/client/x.tsx').length,
    0,
  );
  assert.equal(
    findForbiddenUiWords(
      '<p>Nenhum webhook configurado.</p>',
      'src/client/channels/connections-screen.tsx',
    ).length,
    0,
  );
});
