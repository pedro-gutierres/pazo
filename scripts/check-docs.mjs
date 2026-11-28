#!/usr/bin/env node
// Valida consistência da documentação contra o código real:
// 1. Referências a migrações existentes em migrations/
// 2. Ausência de termos legados já substituídos (Paddle, src/funnels, /api/funnels)
// 3. Links relativos entre arquivos Markdown válidos
// 4. Variáveis de ambiente em src/shared/types.ts documentadas em .dev.vars.example
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const errors = [];

function walkMarkdown(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, out);
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

const existingMigrations = new Set(
  fs.readdirSync(path.join(ROOT, 'migrations')).filter((f) => f.endsWith('.sql')),
);
const existingMigrationNums = new Set([...existingMigrations].map((f) => f.slice(0, 4)));

const rootDocs = ['README.md', 'AGENTS.md', 'CONTRIBUTING.md']
  .map((f) => path.join(ROOT, f))
  .filter((f) => fs.existsSync(f));
const docsFiles = walkMarkdown(path.join(ROOT, 'docs'));
const allDocs = [...rootDocs, ...docsFiles];

// 1. Verificar referências a migrações e links relativos em todos os docs
for (const file of allDocs) {
  const relFile = path.relative(ROOT, file).replaceAll(path.sep, '/');
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/);

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    // Ignorar exemplos explícitos de nomenclatura ("ex.:" ou "Exemplo:")
    const isExampleLine = /\b(?:ex\.:|exemplo\b)/i.test(line);

    // 1a. Qualquer arquivo migrations/NNNN_*.sql mencionado
    for (const match of line.matchAll(/\b(?:migrations\/)?(\d{4}_[a-z0-9_]+\.sql)\b/gi)) {
      const migName = match[1];
      if (!isExampleLine && !existingMigrations.has(migName)) {
        errors.push(
          `${relFile}:${lineNo} referencia migração inexistente "${migName}" (disponíveis: ${[...existingMigrations].join(', ')})`,
        );
      }
    }

    // 1b. Referências textuais a intervalos de migrações como "migrações D1 `0026` a `0028`"
    if (!isExampleLine && /migraç(?:ão|ões)/i.test(line)) {
      for (const match of line.matchAll(/`(\d{4})`/g)) {
        const num = match[1];
        if (!existingMigrationNums.has(num)) {
          errors.push(`${relFile}:${lineNo} cita migração "${num}" inexistente em migrations/`);
        }
      }
    }
  });

  // 1c. Links Markdown relativos (ignorando URLs externas, âncoras puras e blocos de código)
  const stripped = content.replace(/```[\s\S]*?```/g, '');
  for (const match of stripped.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const rawTarget = match[1].trim().split(/\s+/)[0];
    if (!rawTarget || rawTarget.startsWith('#') || /^(?:https?:|mailto:|file:)/i.test(rawTarget)) {
      continue;
    }
    const targetPath = rawTarget.split('#')[0];
    if (!targetPath) continue;
    const resolved = path.resolve(path.dirname(file), targetPath);
    if (!fs.existsSync(resolved)) {
      errors.push(`${relFile} contém link quebrado para "${rawTarget}"`);
    }
  }
}

// 2. Verificar termos legados nos documentos operacionais ativos (exclui ADRs históricos)
const activeDocs = [
  'README.md',
  'AGENTS.md',
  'docs/README.md',
  'docs/architecture.md',
  'docs/README-HOMOLOGACAO.md',
];
const forbiddenPatterns = [
  { regex: /\bpaddle\b/i, hint: 'use Stripe Billing (Paddle foi substituído)' },
  {
    regex: /\bsrc\/funnels\b|\broutes\/funnels\b|\/api\/funnels\b|\bfunnel_id\b/i,
    hint: 'use rules / rule_id (funnels foi renomeado)',
  },
];
for (const rel of activeDocs) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const content = fs.readFileSync(full, 'utf8');
  for (const { regex, hint } of forbiddenPatterns) {
    if (regex.test(content)) {
      errors.push(`${rel} ainda contém referência obsoleta (${regex}): ${hint}`);
    }
  }
}

// 3. Verificar se todas as variáveis não-binding de interface Env estão em .dev.vars.example ou wrangler.jsonc
const envTypesSrc = fs.readFileSync(path.join(ROOT, 'src/shared/types.ts'), 'utf8');
const envBlockMatch = envTypesSrc.match(/export interface Env \{([\s\S]*?)\n\}/);
const devVarsExamplePath = path.join(ROOT, '.dev.vars.example');
const wranglerSrc = fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8');

if (!fs.existsSync(devVarsExamplePath)) {
  errors.push('Arquivo obrigatório .dev.vars.example não encontrado na raiz.');
} else if (envBlockMatch) {
  const devVarsExample = fs.readFileSync(devVarsExamplePath, 'utf8');
  const bindings = new Set([
    'DB',
    'INBOX',
    'WA_IMPORT',
    'MEDIA_BUCKET',
    'AI',
    'ASSETS',
    'AUTH_LIMITS',
  ]);
  const envKeys = [...envBlockMatch[1].matchAll(/^\s*([A-Z0-9_]+)\??\s*:/gm)].map((m) => m[1]);

  for (const key of envKeys) {
    if (bindings.has(key)) continue;
    const inDevVars = new RegExp(`^#?\\s*${key}=`, 'm').test(devVarsExample);
    const inWranglerVars = new RegExp(`"${key}"\\s*:`).test(wranglerSrc);
    if (!inDevVars && !inWranglerVars) {
      errors.push(
        `Variável de ambiente "${key}" declarada em src/shared/types.ts não está documentada em .dev.vars.example nem em wrangler.jsonc.`,
      );
    }
  }
}

if (errors.length > 0) {
  console.error('\n[check:docs] Inconsistências encontradas na documentação:\n');
  for (const err of errors) console.error(`  ✖ ${err}`);
  console.error('');
  process.exit(1);
}

console.log(
  `[check:docs] OK — ${allDocs.length} arquivos Markdown, ${existingMigrations.size} migração(ões) e .dev.vars.example consistentes.`,
);
