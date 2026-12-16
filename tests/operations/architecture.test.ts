import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { BUSINESS_DOMAINS } from './business-domains';
import { channelBoundaryLeaks } from './channel-boundary';
import { LIMIT_EXCEPTIONS } from './limit-exceptions';

// Catraca de arquitetura: transforma as regras do AGENTS.md em verificações automáticas.
// Os máximos só podem cair. Ao corrigir uma violação, baixe o máximo correspondente no mesmo
// commit; o teste também falha quando a contagem fica abaixo do máximo, para a folga não
// ser reaproveitada depois.
const MAX = {
  domainDeepImports: 0,
  sharedImportsDomain: 0,
  coreImportsVertical: 0,
  verticalImportsVertical: 0,
  domainImportsRoutes: 0,
  domainImportsApp: 0,
  symbolCycles: 0,
  channelCoreReachesChannel: 0,
  httpResponseInDomains: 0,
  sqlOutsideRepos: 0,
  clientImportsWorker: 0,
  routesImportRepos: 0,
  clinicVocabulary: 0,
  portugueseIdentifiers: 0,
  silentListLimits: 0,
  largeFiles: 0,
  routeFileLines: 0,
  trivialPassthroughFiles: 0,
  reexportsOutsideIndex: 16,
  integrationsImportsOwners: 0,
  integrationTokensOutsideIntegrations: 0,
  integrationHostsOutsideIntegrations: 0,
};

type MetricKey = keyof typeof MAX;

interface Finding {
  file: string;
  line: number;
  detail: string;
}

const RULES: Record<MetricKey, string> = {
  domainDeepImports:
    'AGENTS.md (Mapa dos domínios): use o index.ts do domínio como fronteira pública; não importe módulos internos de outro domínio.',
  sharedImportsDomain:
    'AGENTS.md (Mapa dos domínios): src/shared/ é infraestrutura transversal e não pode importar domínios, app, routes, views ou client.',
  coreImportsVertical:
    'AGENTS.md (Regra 1): só src/app/runtime/verticals-registry.ts pode importar src/verticals/; o núcleo, rotas, views e o restante de src/app/ acessam verticais pelo registro único.',
  verticalImportsVertical:
    'AGENTS.md (Mapa dos domínios): uma vertical em src/verticals/<id>/ nunca importa outra vertical.',
  domainImportsRoutes:
    'AGENTS.md (Regra 5 — Pirâmide de camadas): domínios e verticais nunca importam src/routes/; rotas ficam no topo e delegam para baixo.',
  domainImportsApp:
    'AGENTS.md (Mapa dos domínios — Pirâmide de camadas): domínios, verticais e shared nunca importam src/app/; src/app/ é a camada de composição no topo.',
  symbolCycles:
    'AGENTS.md (Arquitetura limpa): o backend não pode ter ciclos reais de dependência entre arquivos em nível de símbolo.',
  channelCoreReachesChannel:
    'AGENTS.md (Mapa dos domínios): src/channels/core/ não chega a whatsapp/ nem instagram/, nem por caminho indireto; o que é de um canal entra pelo contrato em channel-adapter.ts.',
  httpResponseInDomains:
    'AGENTS.md (Regra 5 — HTTP vs Domínio): só src/routes/ (além de src/shared/, src/views/ e src/index.ts) constrói respostas HTTP (jsonResponse, htmlResponse, assistantResponse, new Response, Response.redirect/json/error); domínios e src/app/ devolvem dados ou lançam AppError.',
  sqlOutsideRepos:
    'AGENTS.md (Mapa dos domínios): persistência SQL/D1 (.prepare, .batch, .exec) deve ficar nos arquivos *-repo.ts.',
  clientImportsWorker:
    'AGENTS.md (Mapa dos domínios): src/client/ deve importar apenas contratos (*-contract.ts) ou módulos puros de src/shared/, nunca módulos internos ou index.ts de domínios do Worker.',
  routesImportRepos:
    'AGENTS.md (Regra 5 — Rotas finas): src/routes/ delega ao domínio e não importa *-repo.ts diretamente.',
  clinicVocabulary:
    'AGENTS.md (Regra 2) e docs/architecture.md (Vocabulário): termos proibidos do glossário (patient, procedure, contact_wa_id, is_paused, last_message, sender_type, idx_messages_conversa, clínica legada) não podem crescer.',
  portugueseIdentifiers:
    'AGENTS.md (Fluxo de trabalho — Idioma): status de agendamento e slugs do Funil devem ser identificadores em inglês.',
  silentListLimits:
    'AGENTS.md (Listas sem corte silencioso): todo LIMIT > 1 em SQL deve paginar, informar o total ou estar justificado em LIMIT_EXCEPTIONS.',
  largeFiles:
    'AGENTS.md (Coesão de arquivos): arquivos de src/ acima de 900 linhas precisam estar justificados em LARGE_FILE_EXCEPTIONS.',
  routeFileLines:
    'AGENTS.md (Regra 5 — Rotas finas): arquivos em src/routes/ têm limite de 350 linhas e o dispatcher.ts tem limite de 400 linhas.',
  trivialPassthroughFiles:
    'AGENTS.md (Coesão de arquivos): importe do módulo responsável e reserve as fronteiras públicas para index.ts. Um index.ts que só repassa um único arquivo também é ponte.',
  reexportsOutsideIndex:
    'AGENTS.md (Coesão de arquivos): só index.ts repassa símbolos de outro arquivo; os demais exportam o que declaram e quem usa importa do módulo responsável.',
  integrationsImportsOwners:
    'ADR 0004 (Base de integrações): src/integrations/ só fala com os serviços; não importa payments, agenda, catalog, contacts nem verticais. Quem liga o resultado ao dono do dado é src/app/.',
  integrationTokensOutsideIntegrations:
    'ADR 0004 (Base de integrações): os tokens das integrações (refresh_token_enc, code_verifier_enc, pending_tokens_enc e access_token_enc de integration_connections) só aparecem em src/integrations/.',
  integrationHostsOutsideIntegrations:
    'ADR 0004 (Base de integrações): endereços dos serviços (Mercado Pago, Google, products.json da Shopify) só aparecem nos adaptadores de src/integrations/.',
};

// Domínios donos dos dados que as integrações alimentam (ligados só por src/app/).
const INTEGRATION_OWNER_DOMAINS = new Set([
  'payments',
  'agenda',
  'catalog',
  'contacts',
  'verticals',
]);
const INTEGRATION_TOKEN_RE = /\b(?:refresh_token_enc|code_verifier_enc|pending_tokens_enc)\b/g;
const INTEGRATION_HOST_RE =
  /\b(?:api\.mercadopago\.com|auth\.mercadopago\.com(?:\.br)?|(?:[a-z0-9-]+\.)?googleapis\.com|accounts\.google\.com)\b|\/products\.json\b/g;

const LARGE_FILE_EXCEPTIONS: ReadonlyArray<{ file: string; reason: string }> = [];

const LARGE_FILE_LINE_LIMIT = 900;
const ROUTE_FILE_LINE_LIMIT = 350;
const DISPATCHER_FILE_LINE_LIMIT = 400;

const TRIVIAL_PASSTHROUGH_RE =
  /^\s*export\s*(?:(?:type\s*)?\{[^}]*\}|\*)\s*from\s*(?:'[^'\n]+'|"[^"\n]+")\s*;?\s*$/;
const STRING_OR_COMMENT_RE =
  /('(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

function walkFiles(dir: string, extensions: readonly string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walkFiles(full, extensions);
      return extensions.some((ext) => entry.name.endsWith(ext)) ? [full] : [];
    })
    .sort();
}

function stripCommentsPreserveLines(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function trivialPassthroughLine(source: string): number | undefined {
  const normalized = source.replace(STRING_OR_COMMENT_RE, (token, literal: string | undefined) => {
    const whitespace = token.replace(/[^\n]/g, ' ');
    return literal === undefined ? whitespace : "'_'" + whitespace;
  });
  if (TRIVIAL_PASSTHROUGH_RE.test(normalized)) {
    return lineAt(normalized, normalized.indexOf('export'));
  }
}

const REEXPORT_RE =
  /export\s*(?:(?:type\s*)?\{[^}]*\}|\*(?:\s*as\s+\w+)?)\s*from\s*('[^'\n]+'|"[^"\n]+")\s*;?/g;

function withoutComments(source: string): string {
  return source.replace(STRING_OR_COMMENT_RE, (token, literal: string | undefined) =>
    literal === undefined ? token.replace(/[^\n]/g, ' ') : token,
  );
}

function reexportLines(source: string): number[] {
  const code = withoutComments(source);
  return [...code.matchAll(REEXPORT_RE)].map((match) => lineAt(code, match.index));
}

// index.ts sem nada próprio que repassa um único arquivo é só outro nome para ele.
function singleSourceBarrelLine(source: string): number | undefined {
  const code = withoutComments(source);
  const matches = [...code.matchAll(REEXPORT_RE)];
  if (!matches.length || code.replace(REEXPORT_RE, '').trim() !== '') return undefined;
  const sources = new Set(matches.map((match) => match[1]!.slice(1, -1)));
  return sources.size === 1 ? lineAt(code, matches[0]!.index) : undefined;
}

function countFileLines(source: string): number {
  const lines = source.split('\n').length;
  return lines - Number(source === '' || source.endsWith('\n'));
}

test('Catraca de coesão: reconhece re-exports com símbolos de comentário ou chaves em literais', () => {
  assert.deepEqual(
    [
      trivialPassthroughLine("export { item as '}' } from './item';"),
      trivialPassthroughLine("export * from './dir//item';"),
    ],
    [1, 1],
  );
  assert.equal(trivialPassthroughLine("/* nota */\nexport type { Item } from './item';"), 2);
  assert.equal(trivialPassthroughLine("export * from './item';\nexport const own = 1;"), undefined);
});

test('Catraca de coesão: index.ts que repassa um único arquivo é ponte', () => {
  assert.equal(singleSourceBarrelLine("export { a, b } from './repo';\n"), 1);
  assert.equal(
    singleSourceBarrelLine(
      "// nota\nexport { a } from './repo';\nexport type { B } from './repo';",
    ),
    2,
  );
  assert.equal(
    singleSourceBarrelLine("export { a } from './repo';\nexport { c } from './other';"),
    undefined,
  );
  assert.equal(
    singleSourceBarrelLine("export { a } from './repo';\nexport const own = 1;"),
    undefined,
  );
});

test('Catraca de coesão: conta repasses fora de index.ts', () => {
  assert.deepEqual(
    reexportLines(
      "import x from './x';\nexport { a } from './a';\n// export { b } from './b';\nexport * as c from './c';",
    ),
    [2, 4],
  );
});

test('Catraca de coesão: a quebra final termina a última linha', () => {
  assert.equal(countFileLines('x\n'.repeat(350)), 350);
  assert.equal(countFileLines('x\n'.repeat(349) + 'x'), 350);
});

function lineAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
}

function extractRelativeImports(stripped: string): Array<{ spec: string; line: number }> {
  const out: Array<{ spec: string; line: number }> = [];
  const re = /(?:^|[^\w$])(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/gm;
  for (const match of stripped.matchAll(re)) {
    out.push({ spec: match[1], line: lineAt(stripped, match.index ?? 0) });
  }
  return out;
}

function resolveImportToSrc(file: string, spec: string): string {
  return path
    .relative('src', path.resolve(path.dirname(file), spec))
    .replace(/\\/g, '/')
    .replace(/\.(?:tsx?|mjs|js)$/, '');
}

function collectMetrics() {
  const srcFiles = walkFiles('src', ['.ts', '.tsx']);
  const migrationFiles = walkFiles('migrations', ['.sql']);

  const findings: Record<MetricKey, Finding[]> = {
    domainDeepImports: [],
    sharedImportsDomain: [],
    coreImportsVertical: [],
    verticalImportsVertical: [],
    domainImportsRoutes: [],
    domainImportsApp: [],
    symbolCycles: [],
    channelCoreReachesChannel: [],
    httpResponseInDomains: [],
    sqlOutsideRepos: [],
    clientImportsWorker: [],
    routesImportRepos: [],
    clinicVocabulary: [],
    portugueseIdentifiers: [],
    silentListLimits: [],
    largeFiles: [],
    routeFileLines: [],
    trivialPassthroughFiles: [],
    reexportsOutsideIndex: [],
    integrationsImportsOwners: [],
    integrationTokensOutsideIntegrations: [],
    integrationHostsOutsideIntegrations: [],
  };

  const limitCounts = new Map<string, number>();
  const largeFileSeen = new Set<string>();

  for (const file of srcFiles) {
    const normalizedFile = file.replace(/\\/g, '/');
    const relFromSrc = path.relative('src', file).replace(/\\/g, '/');
    const topDir = relFromSrc.split('/')[0];
    const raw = fs.readFileSync(file, 'utf8');
    const stripped = stripCommentsPreserveLines(raw);
    const isDts = normalizedFile.endsWith('.d.ts');

    // 1. Imports
    for (const imp of extractRelativeImports(stripped)) {
      const target = resolveImportToSrc(file, imp.spec);
      const targetParts = target.split('/');
      const targetTop = targetParts[0];
      const isDomainIndex = target === targetTop || target === `${targetTop}/index`;
      const isContract = /(?:^|\/)(?:.*-contract|contract)$/.test(target);
      const sourceParts = relFromSrc.split('/');

      const isSourceContract = /(?:^|\/)(?:.*-contract|contract)\.(?:tsx?|mjs|js)$/.test(
        relFromSrc,
      );

      if (BUSINESS_DOMAINS.has(targetTop) && topDir !== targetTop && !isDomainIndex) {
        if (!((topDir === 'client' || isSourceContract) && isContract)) {
          findings.domainDeepImports.push({
            file: normalizedFile,
            line: imp.line,
            detail: `importa '${target}' em vez de '${targetTop}'`,
          });
        }
      }

      if (targetTop === 'verticals') {
        const targetVertical = targetParts[1];
        const isVerticalIndex =
          target === `verticals/${targetVertical}` ||
          target === `verticals/${targetVertical}/index`;
        if (topDir === 'verticals') {
          const sourceVertical = sourceParts[1];
          if (sourceVertical && targetVertical && sourceVertical !== targetVertical) {
            findings.verticalImportsVertical.push({
              file: normalizedFile,
              line: imp.line,
              detail: `vertical '${sourceVertical}' importa vertical '${targetVertical}'`,
            });
          }
        } else if (topDir !== 'client' && relFromSrc !== 'app/runtime/verticals-registry.ts') {
          findings.coreImportsVertical.push({
            file: normalizedFile,
            line: imp.line,
            detail: `'${relFromSrc}' importa '${target}' fora de app/runtime/verticals-registry.ts`,
          });
        } else if (topDir !== 'client' && targetVertical && !isVerticalIndex) {
          findings.domainDeepImports.push({
            file: normalizedFile,
            line: imp.line,
            detail: `importa '${target}' em vez de 'verticals/${targetVertical}'`,
          });
        }
      }

      if (
        topDir === 'shared' &&
        (BUSINESS_DOMAINS.has(targetTop) ||
          targetTop === 'verticals' ||
          targetTop === 'app' ||
          targetTop === 'routes' ||
          targetTop === 'views' ||
          targetTop === 'client' ||
          target === 'db')
      ) {
        findings.sharedImportsDomain.push({
          file: normalizedFile,
          line: imp.line,
          detail: `shared importa '${target}'`,
        });
      }

      if (topDir === 'client' && targetTop !== 'client') {
        const allowedClientTarget =
          (isContract && targetTop !== 'verticals') || targetTop === 'shared';
        if (!allowedClientTarget) {
          findings.clientImportsWorker.push({
            file: normalizedFile,
            line: imp.line,
            detail: `painel importa '${target}' (não é *-contract.ts ou shared)`,
          });
        }
      }

      if (topDir === 'routes' && /-repo$/.test(target)) {
        findings.routesImportRepos.push({
          file: normalizedFile,
          line: imp.line,
          detail: `rota importa repositório '${target}'`,
        });
      }

      if (
        (BUSINESS_DOMAINS.has(topDir) || topDir === 'verticals' || topDir === 'app') &&
        targetTop === 'routes'
      ) {
        findings.domainImportsRoutes.push({
          file: normalizedFile,
          line: imp.line,
          detail: `'${relFromSrc}' importa rota '${target}'`,
        });
      }

      if (topDir === 'integrations' && INTEGRATION_OWNER_DOMAINS.has(targetTop ?? '')) {
        findings.integrationsImportsOwners.push({
          file: normalizedFile,
          line: imp.line,
          detail: `integrações importam '${target}'`,
        });
      }

      if ((BUSINESS_DOMAINS.has(topDir) || topDir === 'verticals') && targetTop === 'app') {
        findings.domainImportsApp.push({
          file: normalizedFile,
          line: imp.line,
          detail: `'${relFromSrc}' importa camada de composição '${target}'`,
        });
      }
    }

    // 1b. Tokens e endereços dos serviços só dentro de src/integrations/
    if (topDir !== 'integrations' && !isDts) {
      for (const match of stripped.matchAll(INTEGRATION_TOKEN_RE)) {
        findings.integrationTokensOutsideIntegrations.push({
          file: normalizedFile,
          line: lineAt(stripped, match.index ?? 0),
          detail: `coluna '${match[0]}' fora de src/integrations/`,
        });
      }
      if (/\bintegration_connections\b/.test(stripped) && /\baccess_token_enc\b/.test(stripped)) {
        findings.integrationTokensOutsideIntegrations.push({
          file: normalizedFile,
          line: 1,
          detail: 'lê access_token_enc de integration_connections fora de src/integrations/',
        });
      }
      for (const match of raw.matchAll(INTEGRATION_HOST_RE)) {
        findings.integrationHostsOutsideIntegrations.push({
          file: normalizedFile,
          line: lineAt(raw, match.index ?? 0),
          detail: `endereço '${match[0]}' fora de src/integrations/`,
        });
      }
    }

    // 2. Resposta HTTP fora de src/routes/ (domínios e src/app/ devolvem dados ou lançam AppError)
    if (
      !isDts &&
      topDir !== 'routes' &&
      topDir !== 'shared' &&
      topDir !== 'views' &&
      topDir !== 'client' &&
      normalizedFile !== 'src/index.ts'
    ) {
      const httpResponseRe =
        /\b(?:jsonResponse|htmlResponse|assistantResponse|tooManyRequestsResponse|new\s+Response|Response\.(?:json|redirect|error))\b/g;
      for (const match of stripped.matchAll(httpResponseRe)) {
        findings.httpResponseInDomains.push({
          file: normalizedFile,
          line: lineAt(stripped, match.index ?? 0),
          detail: `resposta HTTP '${match[0]}' fora de src/routes/`,
        });
      }
    }

    // 2b. SQL fora de *-repo.ts
    if (!isDts && !normalizedFile.endsWith('-repo.ts')) {
      const sqlMatch = /\.(?:prepare|batch|exec)\s*\(/.exec(stripped);
      if (sqlMatch) {
        const totalCalls = stripped.match(/\.(?:prepare|batch|exec)\s*\(/g)?.length ?? 1;
        findings.sqlOutsideRepos.push({
          file: normalizedFile,
          line: lineAt(stripped, sqlMatch.index),
          detail: `${totalCalls} chamada(s) D1 fora de *-repo.ts`,
        });
      }
    }

    // 3. LIMIT numérico > 1 em SQL
    if (!isDts) {
      for (const match of stripped.matchAll(/\bLIMIT\s+(\d+)\b/g)) {
        const limit = Number(match[1]);
        if (limit <= 1) continue;
        const key = `${normalizedFile}#${limit}`;
        limitCounts.set(key, (limitCounts.get(key) ?? 0) + 1);
        const allowed = LIMIT_EXCEPTIONS.find(
          (item) => item.file === normalizedFile && item.limit === limit,
        );
        if (!allowed) {
          findings.silentListLimits.push({
            file: normalizedFile,
            line: lineAt(stripped, match.index ?? 0),
            detail: `LIMIT ${limit} sem exceção justificada`,
          });
        }
      }
    }

    // 4. Coesão de arquivos
    if (!isDts && path.basename(file) !== 'index.ts') {
      const line = trivialPassthroughLine(raw);
      if (line !== undefined) {
        findings.trivialPassthroughFiles.push({
          file: normalizedFile,
          line,
          detail: 'arquivo contém apenas um re-export',
        });
      } else {
        for (const reexport of reexportLines(raw)) {
          findings.reexportsOutsideIndex.push({
            file: normalizedFile,
            line: reexport,
            detail: 'repassa símbolos de outro arquivo fora de index.ts',
          });
        }
      }
    } else if (!isDts && normalizedFile !== 'src/index.ts') {
      const line = singleSourceBarrelLine(raw);
      if (line !== undefined) {
        findings.trivialPassthroughFiles.push({
          file: normalizedFile,
          line,
          detail: 'index.ts só repassa um único arquivo',
        });
      }
    }

    const lines = countFileLines(raw);
    if (lines > LARGE_FILE_LINE_LIMIT) {
      largeFileSeen.add(normalizedFile);
      if (!LARGE_FILE_EXCEPTIONS.some((item) => item.file === normalizedFile)) {
        findings.largeFiles.push({
          file: normalizedFile,
          line: lines,
          detail: `${lines} linhas (limite ${LARGE_FILE_LINE_LIMIT})`,
        });
      }
    }
    const routeLineLimit =
      relFromSrc === 'routes/dispatcher.ts' ? DISPATCHER_FILE_LINE_LIMIT : ROUTE_FILE_LINE_LIMIT;
    if (topDir === 'routes' && lines > routeLineLimit) {
      findings.routeFileLines.push({
        file: normalizedFile,
        line: lines,
        detail: `${lines} linhas (limite ${routeLineLimit})`,
      });
    }
  }

  // 5. Vocabulário proibido pelo glossário (docs/architecture.md#vocabulário) e identificadores em PT-BR
  // Exclui termos legítimos do módulo de saúde ("fotos clínicas",
  // "estética clínica", "psicóloga clínica"), o exemplo multi-segmento "salão, clínica, estúdio",
  // o adjetivo "experiente e paciente" no suporte e o padrão de redação de PII em text.ts.
  const clinicRe =
    /patient|procedure|\bcontact_wa_id\b|\bis_paused\b|\blast_message(?:_at)?\b|\bsender_type\b|\bidx_messages_conversa\b|\bworkspaceId\b|clinica-sorriso|dados da cl[ií]nica|(?<!experiente e )\bpacientes?\b(?!\|contato\|cliente)/gi;
  const ptIdRe =
    /(?<![A-Za-z0-9_])['"](?:pre_agendado|agendado|confirmado|concluido|nao_compareceu|cancelado|novo|qualificando|fechado|perdido)['"]/g;

  for (const file of [...srcFiles, ...migrationFiles]) {
    const normalizedFile = file.replace(/\\/g, '/');
    const raw = fs.readFileSync(file, 'utf8');
    for (const match of raw.matchAll(clinicRe)) {
      // O modelo de nicho de saúde (`health_clinic`) define o vocabulário "paciente(s)" como dado.
      if (
        normalizedFile === 'src/shared/vertical-definitions.ts' &&
        /^pacientes?$/i.test(match[0])
      ) {
        continue;
      }
      findings.clinicVocabulary.push({
        file: normalizedFile,
        line: lineAt(raw, match.index ?? 0),
        detail: `termo '${match[0]}'`,
      });
    }
    for (const match of raw.matchAll(ptIdRe)) {
      findings.portugueseIdentifiers.push({
        file: normalizedFile,
        line: lineAt(raw, match.index ?? 0),
        detail: `identificador ${match[0]}`,
      });
    }
  }

  // 7. Ciclos de dependência em nível de símbolo no backend (Tarjan SCC)
  const backendFiles = srcFiles
    .map((f) => f.replace(/\\/g, '/'))
    .filter((f) => !f.startsWith('src/client/') && !f.endsWith('.d.ts'));
  const resolveFile = (fromFile: string, spec: string): string | null => {
    if (!spec.startsWith('.')) return null;
    const base = path.resolve(path.dirname(fromFile), spec);
    for (const cand of [base + '.ts', base + '.tsx', path.join(base, 'index.ts'), base]) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        return path.relative('.', cand).replace(/\\/g, '/');
      }
    }
    return null;
  };
  const barrelExports = new Map<string, Map<string, string>>();
  for (const file of backendFiles) {
    if (!file.endsWith('/index.ts')) continue;
    const map = new Map<string, string>();
    const content = stripCommentsPreserveLines(fs.readFileSync(file, 'utf8'));
    for (const m of content.matchAll(
      /export\s+(?!type\b)\{([\s\S]*?)\}\s*from\s*['"](\.[^'"]+)['"]/g,
    )) {
      const target = resolveFile(file, m[2]!);
      if (!target) continue;
      for (const part of m[1]!.split(',')) {
        const clean = part.trim();
        if (!clean || clean.startsWith('type ')) continue;
        const asMatch = clean.match(/(\w+)\s+as\s+(\w+)/);
        const name = asMatch ? asMatch[2] : clean.split(/\s+/)[0];
        if (name) map.set(name, target);
      }
    }
    barrelExports.set(file, map);
  }
  const symAdj = new Map<string, Set<string>>();
  for (const file of backendFiles) {
    if (file.endsWith('/index.ts') && file !== 'src/index.ts' && !file.startsWith('src/verticals/'))
      continue;
    const set = new Set<string>();
    const content = stripCommentsPreserveLines(fs.readFileSync(file, 'utf8'));
    for (const m of content.matchAll(
      /import\s+(?!type\b)\{([\s\S]*?)\}\s*from\s*['"](\.[^'"]+)['"]/g,
    )) {
      const target = resolveFile(file, m[2]!);
      if (!target) continue;
      const bmap = barrelExports.get(target);
      if (bmap) {
        for (const part of m[1]!.split(',')) {
          const clean = part.trim();
          if (!clean || clean.startsWith('type ')) continue;
          const real = bmap.get(clean.split(/\s+/)[0]!);
          if (real) set.add(real);
        }
      } else {
        set.add(target);
      }
    }
    symAdj.set(file, set);
  }
  let sccIdx = 0;
  const sccIndex = new Map<string, number>();
  const sccLow = new Map<string, number>();
  const sccOnStack = new Set<string>();
  const sccStack: string[] = [];
  const visitScc = (v: string) => {
    sccIndex.set(v, sccIdx);
    sccLow.set(v, sccIdx);
    sccIdx++;
    sccStack.push(v);
    sccOnStack.add(v);
    for (const w of symAdj.get(v) ?? []) {
      if (!sccIndex.has(w)) {
        visitScc(w);
        sccLow.set(v, Math.min(sccLow.get(v)!, sccLow.get(w)!));
      } else if (sccOnStack.has(w)) {
        sccLow.set(v, Math.min(sccLow.get(v)!, sccIndex.get(w)!));
      }
    }
    if (sccLow.get(v) === sccIndex.get(v)) {
      const comp: string[] = [];
      while (true) {
        const w = sccStack.pop()!;
        sccOnStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length > 1) {
        comp.sort();
        findings.symbolCycles.push({
          file: comp[0]!,
          line: 1,
          detail: `ciclo de runtime entre ${comp.length} arquivos: ${comp.join(' <-> ')}`,
        });
      }
    }
  };
  for (const v of symAdj.keys()) if (!sccIndex.has(v)) visitScc(v);

  for (const trail of channelBoundaryLeaks(backendFiles))
    findings.channelCoreReachesChannel.push({
      file: trail.split(' > ')[0]!,
      line: 1,
      detail: trail,
    });

  return { findings, limitCounts, largeFileSeen };
}

const audit = collectMetrics();

for (const key of Object.keys(MAX) as MetricKey[]) {
  test(`Catraca de arquitetura: ${key} não passa de ${MAX[key]}`, () => {
    const list = audit.findings[key];
    const total = list.length;
    const sample = list
      .slice(0, 12)
      .map((item) => `${item.file}:${item.line} — ${item.detail}`)
      .join('\n  ');
    assert.ok(
      total <= MAX[key],
      `${RULES[key]}\n${key} subiu para ${total} (máximo ${MAX[key]}). Ocorrências:\n  ${sample}`,
    );
    assert.equal(
      total,
      MAX[key],
      `${key} caiu para ${total}: baixe MAX.${key} para ${total} em tests/operations/architecture.test.ts neste mesmo commit.`,
    );
  });
}

test('Catraca de arquitetura: o caminho de core até um canal é achado em qualquer forma de import', () => {
  const core = 'src/channels/core/channel-registry.ts';
  const leaksWith = (file: string, line: string) =>
    channelBoundaryLeaks([core], (name) => (name === file ? line : fs.readFileSync(name, 'utf8')));
  assert.deepEqual(leaksWith(core, ''), []);
  const direct = [
    "import { sendText } from '../whatsapp/whatsapp';",
    "import type { InstagramAccount } from '../instagram/instagram-accounts-repo';",
    "import * as whatsapp from '../whatsapp/whatsapp';",
    "export { sendText } from '../whatsapp/whatsapp';",
    "export * from '../whatsapp/whatsapp';",
    "const load = () => import('../whatsapp/whatsapp');",
    "import '../whatsapp/whatsapp';",
    "import { sendText } from '..';",
    "import { processJob } from '../channel-adapters';",
  ];
  for (const line of direct) assert.notDeepEqual(leaksWith(core, line), [], line);
  // Por outro domínio: core → shared → index de channels → canal.
  assert.deepEqual(
    leaksWith('src/shared/errors.ts', "import { sendText as send } from '../channels';"),
    [`${core} > src/shared/errors.ts > src/channels/whatsapp/whatsapp.ts`],
  );
});

test('Catraca de arquitetura: toda exceção em LIMIT_EXCEPTIONS ainda corresponde ao código', () => {
  const stale: string[] = [];
  for (const exception of LIMIT_EXCEPTIONS) {
    const actual = audit.limitCounts.get(`${exception.file}#${exception.limit}`) ?? 0;
    if (actual !== exception.occurrences) {
      stale.push(
        `${exception.file} (LIMIT ${exception.limit}): esperado ${exception.occurrences}, encontrado ${actual}`,
      );
    }
  }
  assert.deepEqual(
    stale,
    [],
    `Atualize tests/operations/limit-exceptions.ts:\n  ${stale.join('\n  ')}`,
  );
});

test(`Catraca de arquitetura: toda exceção em LARGE_FILE_EXCEPTIONS ainda passa de ${LARGE_FILE_LINE_LIMIT} linhas`, () => {
  const stale = LARGE_FILE_EXCEPTIONS.filter((item) => !audit.largeFileSeen.has(item.file)).map(
    (item) => item.file,
  );
  assert.deepEqual(
    stale,
    [],
    `Remova de LARGE_FILE_EXCEPTIONS os arquivos que já ficaram <= ${LARGE_FILE_LINE_LIMIT} linhas:\n  ${stale.join('\n  ')}`,
  );
});

test('Catraca de arquitetura: Worker e painel compilam em TypeScript estrito', () => {
  const base = JSON.parse(fs.readFileSync('tsconfig.base.json', 'utf8')) as {
    compilerOptions?: { strict?: boolean; noUncheckedIndexedAccess?: boolean };
  };
  assert.equal(base.compilerOptions?.strict, true, 'tsconfig.base.json deve manter strict: true');
  assert.equal(
    base.compilerOptions?.noUncheckedIndexedAccess,
    true,
    'tsconfig.base.json deve manter noUncheckedIndexedAccess: true',
  );
  for (const file of ['tsconfig.json', 'tsconfig.client.json']) {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      extends?: string;
      compilerOptions?: {
        strict?: boolean;
        noImplicitAny?: boolean;
        noUncheckedIndexedAccess?: boolean;
      };
    };
    assert.equal(cfg.extends, './tsconfig.base.json', `${file} deve estender tsconfig.base.json`);
    assert.notEqual(cfg.compilerOptions?.strict, false, `${file} não pode desligar strict`);
    assert.notEqual(
      cfg.compilerOptions?.noImplicitAny,
      false,
      `${file} não pode desligar noImplicitAny`,
    );
    assert.notEqual(
      cfg.compilerOptions?.noUncheckedIndexedAccess,
      false,
      `${file} não pode desligar noUncheckedIndexedAccess`,
    );
  }
});

test('Catraca de arquitetura: raiz de src/ contém apenas index.ts', () => {
  const rootFiles = fs
    .readdirSync('src', { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(
    rootFiles,
    ['index.ts'],
    `AGENTS.md (Mapa dos domínios): a raiz de src/ só pode conter index.ts. Encontrado: ${rootFiles.join(', ')}`,
  );
});

test('Catraca de arquitetura: raiz de src/client/ contém apenas globals.d.ts', () => {
  const rootFiles = fs
    .readdirSync('src/client', { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(
    rootFiles,
    ['globals.d.ts'],
    `AGENTS.md (Mapa dos domínios): cada arquivo do frontend mora na pasta da sua tela (ou em core/, ui/, components/ ou public/). Encontrado na raiz: ${rootFiles.join(', ')}`,
  );
});

// Agentes procuram arquivos pelo nome: dois arquivos com o mesmo nome obrigam a abrir os dois
// para saber qual é o certo. Só a porta de entrada dos domínios (index.ts) se repete.
test('Catraca de arquitetura: nomes de arquivo em src/ são únicos (exceto index.ts)', () => {
  const byName = new Map<string, string[]>();
  for (const file of walkFiles('src', ['.ts', '.tsx', '.css'])) {
    const name = path.basename(file);
    if (name === 'index.ts') continue;
    byName.set(name, [...(byName.get(name) ?? []), file]);
  }
  const repeated = [...byName.values()].filter((files) => files.length > 1);
  assert.deepEqual(
    repeated,
    [],
    'Dê ao arquivo novo um prefixo do assunto (ex.: catalog-api.ts, billing-types.ts, agenda-routes.ts).',
  );
});
