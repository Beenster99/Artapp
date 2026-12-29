// Run before every release: node tools/stamp.mjs
// Writes VERSION in sw.js, a fingerprint of the files, so installed copies notice the change. Also writes the version
// number people see, in js/version.js: one more than the number that is live on main. Running it again changes nothing.
// If someone else published first: take their sw.js and js/version.js, then run this again.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
const src = readFileSync('sw.js', 'utf8').replace(/const VERSION = '.*?'/, "const VERSION = 'dev'");
const files = [...src.match(/const FILES = \[(.*?)\]/s)[1].matchAll(/'(.*?)'/g)].map(m => m[1]).filter(f => f !== './' && f !== 'js/version.js');
const h = createHash('sha256').update(src);
for (const f of files) h.update(readFileSync(f));
const v = h.digest('hex').slice(0, 10);
writeFileSync('sw.js', src.replace("'dev'", `'${v}'`));

const FILE = 'js/version.js', read = s => ({ n: +(/RELEASE = (\d+)/.exec(s)?.[1] || 0), id: /files: (\w+)/.exec(s)?.[1], text: s });
const git = c => execSync('git ' + c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 });
let live = null, first = 0;
try { git('fetch -q origin main'); first = +git('rev-list --count FETCH_HEAD'); live = read(git(`show FETCH_HEAD:${FILE}`)); }
catch { if (!first) console.warn('Could not ask main for the live number, so counting on from this copy.'); }
const here = read(existsSync(FILE) ? readFileSync(FILE, 'utf8') : ''), from = live?.n || first || here.n;
let out = here;
if (live?.id === v) out = live;
else if (here.id !== v || here.n !== from + 1) out = read(`// Written by tools/stamp.mjs, for files: ${v}\nexport const RELEASE = ${from + 1}, RELEASED = '${new Date().toISOString()}';\n`);
writeFileSync(FILE, out.text);
console.log(`version ${out.n} (${v})`);
