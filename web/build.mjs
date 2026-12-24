// Builds the window's page into ../page, which is committed: users of the app need no Node.
import { execFileSync } from 'node:child_process';
import { copyFileSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

process.chdir(import.meta.dirname);
execFileSync(process.execPath, ['node_modules/@astryxdesign/cli/clients/cli/bin/astryx.mjs', 'theme', 'build', 'src/theme.mjs', '--out', 'theme/sakura.css'],
  { stdio: ['ignore', 'ignore', 'inherit'] });
await build({
  entryPoints: { ui: 'src/main.jsx' },
  outdir: '../page',
  bundle: true,
  minify: true,
  format: 'iife',
  globalName: 'hana',  // the page's exports, for tests/window.js
  jsx: 'automatic',
  target: ['chrome125', 'safari26'],
  loader: { '.svg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',  // the licence texts are in ../licenses
  charset: 'utf8',
  logLevel: 'warning',
});
copyFileSync('src/ui.html', '../page/ui.html');
rmSync('theme', { recursive: true });
