// Collects the licence texts of all libraries inside the program into ../licenses/libraries.txt. Run it after changing one.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

process.chdir(import.meta.dirname);
const texts = new Map();  // text -> the libraries that have it
function add(name, folder, license) {
  const files = readdirSync(folder).filter((file) => /^(licen[cs]e|copying|notice|unlicense)/i.test(file) && !/\.(rs|js|html)$/i.test(file));
  const text = files.map((file) => readFileSync(join(folder, file), 'utf8').replace(/\r\n/g, '\n').trim()).join('\n\n') || `(${license}; the package has no licence file)`;
  texts.set(text, [...(texts.get(text) || []), `${name} (${license})`]);
}
const { packages } = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked',
  ...['x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu', 'aarch64-apple-darwin'].flatMap((system) => ['--filter-platform', system])], { cwd: '..', encoding: 'utf8', maxBuffer: 1 << 28 }));
for (const p of packages) if (p.source) add(`${p.name} ${p.version}`, dirname(p.manifest_path), p.license);
for (const name of ['@astryxdesign/core', '@astryxdesign/theme-neutral', '@stylexjs/stylex', 'react', 'react-dom', 'scheduler', 'lucide-react']) {
  const folder = join('node_modules', name);
  const { version, license } = JSON.parse(readFileSync(join(folder, 'package.json')));
  // Astryx and StyleX come without the text. In their repositories it is the one of React: MIT, Meta Platforms, Inc.
  add(`${name} ${version}`, /^@(astryxdesign|stylexjs)/.test(name) ? 'node_modules/react' : folder, license);
}
writeFileSync('../licenses/libraries.txt', [...texts].map(([text, names]) => `${names.join('\n')}\n\n${text}\n`).join(`\n${'='.repeat(100)}\n\n`));
