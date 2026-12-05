import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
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

const cssBuild = spawnSync(
  process.execPath,
  [
    'node_modules/tailwindcss/lib/cli.js',
    '-c',
    'tailwind.config.cjs',
    '-i',
    'src/styles/tailwind.css',
    '--minify',
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
if (cssBuild.error) throw cssBuild.error;
if (cssBuild.status !== 0) process.exit(cssBuild.status ?? 1);

const css = cssBuild.stdout;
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
