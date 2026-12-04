#!/usr/bin/env node
// Runner unificado de testes do Pazo: descobre tests/**/*.test.ts, garante Node 24+,
// gera bundles do client quando necessário e executa cada suíte em processo isolado.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

async function assertNodeRuntime() {
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (major < 24) {
    console.error(
      `\n[Pazo Tests] Node.js v${process.versions.node} não é suportado.\n` +
        `Este projeto exige Node.js 24+ (suporte nativo a "node:sqlite").\n` +
        `Dica: execute "nvm use" na raiz do repositório (arquivo .nvmrc) ou instale o Node.js 24+.\n`,
    );
    process.exit(1);
  }
  try {
    await import('node:sqlite');
  } catch (err) {
    console.error(
      `\n[Pazo Tests] Falha ao carregar "node:sqlite" no Node.js v${process.versions.node}.\n` +
        `Verifique sua instalação do Node.js 24+ (execute "nvm use").\n`,
      err,
    );
    process.exit(1);
  }
}

function discoverTests(rootDir) {
  const found = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'helpers') continue;
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
        found.push(path.relative(process.cwd(), fullPath).replaceAll(path.sep, '/'));
      }
    }
  }
  walk(rootDir);
  return found.sort();
}

function runClientBuild() {
  const res = spawnSync(process.execPath, ['scripts/build-client.mjs'], {
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.error(
      '[Pazo Tests] Falha ao compilar os bundles do client (scripts/build-client.mjs).',
    );
    process.exit(res.status ?? 1);
  }
}

async function runSuite(testFile) {
  const relWithoutExt = testFile.replace(/^tests\//, '').replace(/\.ts$/, '');
  const outfile = path.join('.wrangler', 'tmp', 'tests', `${relWithoutExt}.mjs`);
  fs.mkdirSync(path.dirname(outfile), { recursive: true });

  await build({
    entryPoints: [testFile],
    outfile,
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    logLevel: 'error',
  });

  const startedAt = Date.now();
  const res = spawnSync(process.execPath, ['--test', outfile], {
    stdio: 'inherit',
  });
  return {
    file: testFile,
    ok: res.status === 0,
    durationMs: Date.now() - startedAt,
  };
}

async function runAll({ filters, skipBuild }) {
  const allTests = discoverTests(path.resolve('tests'));
  const selected =
    filters.length === 0
      ? allTests
      : allTests.filter((file) =>
          filters.some((f) => file.toLowerCase().includes(f.toLowerCase())),
        );

  if (selected.length === 0) {
    console.error(`[Pazo Tests] Nenhuma suíte encontrada para filtro(s): ${filters.join(', ')}`);
    console.error(`Suítes disponíveis:\n  - ${allTests.join('\n  - ')}`);
    return false;
  }

  const needsClientBuild = selected.some((file) =>
    ['frontend-ui.test.ts', 'operations-billing.test.ts', 'panel-bundles.test.ts'].includes(
      path.basename(file),
    ),
  );
  if (!skipBuild && needsClientBuild) {
    runClientBuild();
  }

  const results = [];
  for (const testFile of selected) {
    console.log(`\n▶ ${testFile}`);
    const result = await runSuite(testFile);
    results.push(result);
    if (!result.ok) {
      console.error(`✖ Falhou: ${testFile} (${result.durationMs}ms)`);
      break;
    }
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  const totalMs = results.reduce((sum, r) => sum + r.durationMs, 0);
  console.log(`\n────────────────────────────────────────`);
  console.log(
    `Suítes executadas: ${results.length}/${selected.length} | Aprovadas: ${passed} | Falhas: ${failed} | Tempo: ${(totalMs / 1000).toFixed(2)}s`,
  );
  return failed === 0 && passed === selected.length;
}

await assertNodeRuntime();

const rawArgs = process.argv.slice(2);
const watchMode = rawArgs.includes('--watch') || rawArgs.includes('-w');
const skipBuild = rawArgs.includes('--skip-build');
const filters = rawArgs.filter((arg) => !arg.startsWith('-'));

if (!watchMode) {
  const ok = await runAll({ filters, skipBuild });
  process.exit(ok ? 0 : 1);
}

let running = false;
let rerunQueued = false;
let debounceTimer = null;

async function triggerWatchRun() {
  if (running) {
    rerunQueued = true;
    return;
  }
  running = true;
  try {
    await runAll({ filters, skipBuild });
  } finally {
    running = false;
    if (rerunQueued) {
      rerunQueued = false;
      void triggerWatchRun();
    }
  }
}

await triggerWatchRun();
console.log('\n[Pazo Tests] Modo watch ativo em src/ e tests/ (Ctrl+C para sair)...');

for (const dir of ['src', 'tests']) {
  fs.watch(dir, { recursive: true }, (_event, filename) => {
    if (!filename?.endsWith('.ts')) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      console.log(`\n↻ Alteração detectada em ${dir}/${filename}`);
      void triggerWatchRun();
    }, 200);
  });
}
