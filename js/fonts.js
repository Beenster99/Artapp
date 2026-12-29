// Fonts for text: the ones that come with the app (fonts/, all free to use), and your own from font files, kept on this device.
import { extra, pack, unpack, newId } from './store.js';

// name, file, styles: r regular, b bold, i italic. A missing bold or italic is made by thickening or slanting the regular one.
const LIST = [
  ['Plain', [['Inter', 'inter', 'rbi'], ['Montserrat', 'montserrat', 'rbi'], ['Work Sans', 'work-sans', 'rbi'], ['Oswald', 'oswald', 'rb'], ['Bebas Neue', 'bebas-neue', 'r']]],
  ['Bookish', [['Lora', 'lora', 'rbi'], ['EB Garamond', 'eb-garamond', 'rbi'], ['Playfair Display', 'playfair-display', 'rbi'], ['Cinzel', 'cinzel', 'rb'], ['Roboto Slab', 'roboto-slab', 'rb'], ['Abril Fatface', 'abril-fatface', 'r'], ['Courier Prime', 'courier-prime', 'rbi'], ['Special Elite', 'special-elite', 'r']]],
  ['Handwritten', [['Caveat', 'caveat', 'rb'], ['Patrick Hand', 'patrick-hand', 'r'], ['Kalam', 'kalam', 'rb'], ['Shadows Into Light', 'shadows-into-light', 'r'], ['Amatic SC', 'amatic-sc', 'rb'], ['Permanent Marker', 'permanent-marker', 'r'], ['Dancing Script', 'dancing-script', 'rb'], ['Great Vibes', 'great-vibes', 'r']]],
  ['Lettering', [['Lobster', 'lobster', 'r'], ['Pacifico', 'pacifico', 'r'], ['Bangers', 'bangers', 'r'], ['Comic Neue', 'comic-neue', 'rbi'], ['UnifrakturMaguntia', 'unifrakturmaguntia', 'r']]],
];
const FILES = { r: ['400-normal', '400', 'normal'], b: ['700-normal', '700', 'normal'], i: ['400-italic', '400', 'italic'] };
const built = new Map(LIST.flatMap(([, f]) => f.map(([name, file, has]) => [name, { file, has }])));
export const mine = []; // {id, name}
export const groups = () => [...(mine.length ? [['Mine', mine.map(f => f.name)]] : []), ...LIST.map(([g, f]) => [g, f.map(x => x[0])])];
export const known = name => built.has(name) || mine.some(f => f.name === name);
const family = name => `ArtApp ${name.replace(/["\\]/g, '')}`;
export const css = ({ font, bold, italic }, size) => `${italic ? 'italic ' : ''}${bold ? 700 : 400} ${size}px "${family(font)}", "Helvetica Neue", Arial, sans-serif`;

const state = new Map(); // key: true once ready, or the promise that is getting it ready
const add = async (name, src, weight, style) => { const f = new FontFace(family(name), src, { weight, style }); await f.load(); document.fonts.add(f); };
function want({ font, bold, italic }) {
  const b = built.get(font); if (!b) return mine.some(f => f.name === font) ? [[font, 'own']] : [];
  return [bold && b.has.includes('b') ? 'b' : italic && b.has.includes('i') ? 'i' : 'r'].map(k => [font, k]);
}
export const isReady = t => want(t).every(k => state.get(k.join('/')) === true);
export function ready(t) {
  return Promise.all(want(t).map(([name, k]) => {
    const key = name + '/' + k; if (state.has(key)) return state.get(key);
    const p = (async () => {
      if (k === 'own') { const f = mine.find(f => f.name === name), r = await extra.get('font/' + f.id); await add(name, await unpack(r.data), '400', 'normal'); }
      else { const [file, w, s] = FILES[k]; await add(name, `url(${new URL(`../fonts/${built.get(name).file}-${file}.woff2`, import.meta.url)})`, w, s); }
      state.set(key, true);
    })().catch(e => { state.delete(key); throw new Error(`The font ${name} could not be loaded. ${navigator.onLine === false ? 'Connect to the internet once to get it.' : ''}`.trim(), { cause: e }); });
    state.set(key, p); return p;
  }));
}
export async function load() { for (const k of await extra.keys('font/')) { const r = await extra.get(k); mine.push({ id: r.id, name: r.name }); } mine.sort((a, b) => a.name.localeCompare(b.name)); }
export async function addFile(file) {
  const data = await file.arrayBuffer(), base = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim().slice(0, 50) || 'My font';
  try { await new FontFace('ArtApp check', data.slice(0)).load(); } catch { throw new Error('That is not a font file ArtApp can use. Try a .ttf, .otf or .woff2 file.'); }
  let name = base; for (let i = 2; known(name); i++) name = `${base} ${i}`;
  const id = newId(); await extra.put('font/' + id, { id, name, data: await pack(data) });
  mine.push({ id, name }); mine.sort((a, b) => a.name.localeCompare(b.name)); return name;
}
export async function remove(name) { const i = mine.findIndex(f => f.name === name); if (i < 0) return; await extra.remove('font/' + mine[i].id); mine.splice(i, 1); }
