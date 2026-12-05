import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import {
  CLASSIC_ENTRIES,
  CLIENT_BUILD_OPTIONS,
  PANEL_ENTRIES,
  PUBLIC_MODULE_ENTRIES,
} from './client-entries.mjs';

const moduleEntries = [...PANEL_ENTRIES, ...PUBLIC_MODULE_ENTRIES];
const logicalNames = new Map(
  [...moduleEntries, ...CLASSIC_ENTRIES].map(([name, source]) => [`src/client/${source}`, name]),
);
const entryPoints = (entries) =>
  Object.fromEntries(entries.map(([name, source]) => [name, `src/client/${source}`]));
const options = {
  ...CLIENT_BUILD_OPTIONS,
  outdir: 'public/js',
  entryNames: '[dir]/[name]-[hash]',
  metafile: true,
  write: false,
  logLevel: 'info',
};

function buildCss() {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'pazo-css-'));
  const output = path.join(directory, 'tailwind.css');
  try {
    const result = spawnSync(
      process.execPath,
      [
        'node_modules/tailwindcss/lib/cli.js',
        '-c',
        'tailwind.config.cjs',
        '-i',
        'src/styles/tailwind.css',
        '-o',
        output,
        '--minify',
      ],
      { stdio: 'inherit' },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('O Tailwind não concluiu a compilação do CSS.');
    const contents = fs.readFileSync(output);
    if (contents.length === 0) throw new Error('O Tailwind gerou um arquivo CSS vazio.');
    return contents;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const css = buildCss();
const cssHash = createHash('sha256').update(css).digest('hex').slice(0, 16);
const cssPath = `/css/tailwind-${cssHash}.css`;
const manifest = { 'css/tailwind.css': cssPath };
const js = await Promise.all([
  build({
    ...options,
    entryPoints: entryPoints(moduleEntries),
    chunkNames: 'inbox/chunks/[name]-[hash]',
    format: 'esm',
    splitting: true,
  }),
  build({ ...options, entryPoints: entryPoints(CLASSIC_ENTRIES), format: 'iife' }),
]);
for (const result of js) {
  for (const [file, output] of Object.entries(result.metafile.outputs)) {
    const name = logicalNames.get(output.entryPoint);
    if (name) {
      const relative = path.relative('public', file).replaceAll(path.sep, '/');
      manifest[`js/${name}.js`] = `/${relative}`;
    }
  }
}

// Publica somente depois de compilar o CSS e os dois grafos de JS com sucesso.
for (const dir of ['public/js', 'public/css']) fs.rmSync(dir, { recursive: true, force: true });
for (const { path: file, contents } of js.flatMap((result) => result.outputFiles)) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}
fs.mkdirSync('public/css', { recursive: true });
fs.writeFileSync(`public${cssPath}`, css);
fs.writeFileSync('public/asset-manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
