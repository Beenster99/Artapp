// Run before every release: node tools/stamp.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const src = readFileSync('sw.js', 'utf8').replace(/const VERSION = '.*?'/, "const VERSION = 'dev'");
const files = [...src.match(/const FILES = \[(.*?)\]/s)[1].matchAll(/'(.*?)'/g)].map(m => m[1]).filter(f => f !== './');
const h = createHash('sha256').update(src);
for (const f of files) h.update(readFileSync(f));
const v = h.digest('hex').slice(0, 10);
writeFileSync('sw.js', src.replace("'dev'", `'${v}'`));
console.log('version', v);
