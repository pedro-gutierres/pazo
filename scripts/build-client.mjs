import { build } from 'esbuild';
import { CLASSIC_ENTRIES, CLIENT_BUILD_OPTIONS, PANEL_ENTRIES } from './client-entries.mjs';

await Promise.all(
  [...PANEL_ENTRIES, ...CLASSIC_ENTRIES].map(([name, entry]) =>
    build({
      ...CLIENT_BUILD_OPTIONS,
      entryPoints: [`src/client/${entry}`],
      outfile: `public/js/${name}.js`,
      format: 'iife',
      logLevel: 'info',
    }),
  ),
);
