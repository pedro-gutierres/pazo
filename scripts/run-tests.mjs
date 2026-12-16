#!/usr/bin/env node
// Runner unificado de testes do Pazo: descobre tests/**/*.test.ts, garante Node 24+,
// gera os recursos do frontend, compila as suítes de uma vez e roda várias em paralelo, cada uma
// em processo isolado. Opções: filtros pelo nome do arquivo, --verbose (todos os testes),
// --skip-build, --watch e PAZO_TEST_JOBS=<n> (quantas suítes ao mesmo tempo).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const OUT_DIR = path.join('.wrangler', 'tmp', 'tests');
const MEMORY_PER_SUITE = 512 * 1024 * 1024;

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

function buildFrontend() {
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

/** Compila todas as suítes de uma vez; cada uma vira um arquivo próprio em .wrangler/tmp/tests. */
async function bundleSuites(testFiles) {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  await build({
    entryPoints: testFiles,
    outdir: OUT_DIR,
    outbase: 'tests',
    outExtension: { '.js': '.mjs' },
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    logLevel: 'error',
  });
}

function bundlePath(testFile) {
  return path.join(OUT_DIR, testFile.replace(/^tests\//, '').replace(/\.ts$/, '.mjs'));
}

/** Uma vaga por núcleo, menos um, sem passar da memória livre. PAZO_TEST_JOBS fixa o número. */
function poolSize() {
  const fixed = Number.parseInt(process.env.PAZO_TEST_JOBS ?? '', 10);
  if (fixed > 0) return fixed;
  const byMemory = Math.floor(os.freemem() / MEMORY_PER_SUITE);
  return Math.max(1, Math.min(os.availableParallelism() - 1, byMemory));
}

/** Roda a suíte num processo só dela e guarda a saída, para imprimir tudo junto no fim. */
function runSuite(testFile) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test-reporter=spec', bundlePath(testFile)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.stdout.isTTY ? { ...process.env, FORCE_COLOR: '1' } : process.env,
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    const finish = (exitCode, extra = '') => {
      const output = Buffer.concat(chunks).toString('utf8') + extra;
      const tests = Number(/tests (\d+)/.exec(output)?.[1] ?? 0);
      resolve({
        file: testFile,
        // Arquivo sem nenhum teste é erro: ele passaria calado.
        ok: exitCode === 0 && tests > 0,
        tests,
        output: exitCode === 0 && tests === 0 ? `${output}\nNenhum teste no arquivo.\n` : output,
        durationMs: Date.now() - startedAt,
      });
    };
    child.on('error', (err) => finish(1, `\n${err.stack}\n`));
    child.on('close', (code) => finish(code ?? 1));
  });
}

async function runPool(testFiles, onResult) {
  // As maiores primeiro, para nenhuma suíte grande sobrar sozinha no fim.
  const queue = [...testFiles].sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  const results = [];
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const result = await runSuite(file);
      results.push(result);
      onResult(result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(poolSize(), testFiles.length) }, worker));
  return results;
}

async function runAll({ filters, skipBuild, verbose }) {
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

  const startedAt = Date.now();
  if (!skipBuild) buildFrontend();
  try {
    await bundleSuites(selected);
  } catch {
    console.error('[Pazo Tests] Falha ao compilar as suítes (erros do esbuild acima).');
    return false;
  }

  const showAll = verbose || selected.length === 1;
  const results = await runPool(selected, (result) => {
    const line = `${result.file} (${result.tests} testes, ${result.durationMs}ms)`;
    if (result.ok && !showAll) console.log(`✔ ${line}`);
    else console.log(`\n${result.ok ? '✔' : '✖'} ${line}\n${result.output}`);
  });

  const failed = results.filter((r) => !r.ok);
  const tests = results.reduce((sum, r) => sum + r.tests, 0);
  console.log(`\n────────────────────────────────────────`);
  if (failed.length > 0)
    console.error(`✖ Suítes com falha:\n${failed.map((r) => `  - ${r.file}`).join('\n')}`);
  console.log(
    `Suítes: ${results.length} | Testes: ${tests} | Aprovadas: ${results.length - failed.length} | Falhas: ${failed.length} | Tempo: ${((Date.now() - startedAt) / 1000).toFixed(2)}s`,
  );
  return failed.length === 0;
}

await assertNodeRuntime();

const rawArgs = process.argv.slice(2);
const watchMode = rawArgs.includes('--watch') || rawArgs.includes('-w');
const skipBuild = rawArgs.includes('--skip-build');
const verbose = rawArgs.includes('--verbose');
const filters = rawArgs.filter((arg) => !arg.startsWith('-'));

if (!watchMode) {
  const ok = await runAll({ filters, skipBuild, verbose });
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
    await runAll({ filters, skipBuild, verbose });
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
    if (!/\.tsx?$/.test(filename ?? '')) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      console.log(`\n↻ Alteração detectada em ${dir}/${filename}`);
      void triggerWatchRun();
    }, 200);
  });
}
