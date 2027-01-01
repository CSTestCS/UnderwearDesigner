// Bundles the renderer and writes the reference-texture manifest.
import { build } from 'esbuild';
import { readdirSync, writeFileSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(root, 'app/dist'), { recursive: true });

const pretty = (file) =>
  file
    .replace(/\.png$/i, '')
    .replace(/LegoBlack/g, '')
    .replace(/-edited$/, ' (edited)')
    .replace(/&/g, ' & ')
    .replace(/W([A-Z])/g, ' w/ $1')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

const refs = readdirSync(path.join(root, 'assets/references'))
  .filter((f) => f.toLowerCase().endsWith('.png'))
  .sort()
  .map((file) => ({ file, name: pretty(file) }));
writeFileSync(path.join(root, 'app/dist/references.json'), JSON.stringify(refs, null, 1));
const braRefs = readdirSync(path.join(root, 'assets/bra_references'))
  .filter((f) => f.toLowerCase().endsWith('.png'))
  .sort()
  .map((file) => ({ file, name: pretty(file).replace(/ Black$/, '').replace('TShirt', 'T-Shirt') }));
writeFileSync(path.join(root, 'app/dist/bra_references.json'), JSON.stringify(braRefs, null, 1));
const sockRefs = readdirSync(path.join(root, 'assets/sock_references'))
  .filter((f) => f.toLowerCase().endsWith('.png'))
  .sort()
  .map((file) => ({ file, name: pretty(file).replace(/ S$/, ' (2-tone)') }));
writeFileSync(path.join(root, 'app/dist/sock_references.json'), JSON.stringify(sockRefs, null, 1));

for (const kind of ['prints', 'swatches', 'decals']) {
  const list = readdirSync(path.join(root, 'assets', kind))
    .filter((f) => f.toLowerCase().endsWith('.png'))
    .sort()
    .map((file) => ({ file, name: pretty(file) }));
  writeFileSync(path.join(root, `app/dist/${kind}.json`), JSON.stringify(list, null, 1));
}

await build({
  entryPoints: [path.join(root, 'app/src/main.js')],
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  minify: true,
  sourcemap: false,
  outfile: path.join(root, 'app/dist/bundle.js'),
  logLevel: 'info',
});
console.log(`references: ${refs.length} underwear, ${braRefs.length} bras`);
