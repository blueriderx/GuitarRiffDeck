// Writes dist/sw.js with every built file precached, so the installed app works offline.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';

const dist = 'dist';
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = walk(dist)
  .map((f) => relative(dist, f).split('\\').join('/'))
  .filter((f) => f !== 'sw.js' && !f.endsWith('.txt') && !f.endsWith('LICENSE'))
  .sort();
const hash = createHash('sha256');
for (const f of files) hash.update(f).update(readFileSync(join(dist, f)));
const urls = files.map((f) => './' + f.replace(/index\.html$/, ''));
const tpl = readFileSync('src/sw-template.js', 'utf8');
writeFileSync(join(dist, 'sw.js'), tpl.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(urls)));
if (!urls.includes('./') || !urls.includes('./alphatab/alphaTab.min.js')) throw new Error('precache list incomplete');
console.log(`sw.js: ${urls.length} files precached`);
