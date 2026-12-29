// How much work one screen update takes on the processor, and how many pixels it asks the graphics chip to touch.
import { PENCILS, Stroke } from '../js/brushes.js';
for (const [name, size, alt] of [['fast HB line', 3.4, 1.05], ['side shading', 10, 0.35], ['widest pencil on its side', 80, 0.35]]) {
  const s = new Stroke({ ...PENCILS[1], size }), at = k => ({ x: 1300 + 1200 * Math.sin(k / 20), y: 1000 + 900 * Math.sin(k / 27), p: 0.5, alt, az: 0.7, t: k * 4 }), ms = [], n = [], px = [];
  let k = 0; s.add(at(k++));
  for (let f = 0; f < 600; f++) { const a = performance.now(); for (let j = 0; j < 4; j++) s.add(at(k++)); const d = [...s.take(), ...s.tail([at(k + 1), at(k + 3)])]; const b = new Float32Array(d.length * 8); d.forEach((v, i) => b.set(v, i * 8)); ms.push(performance.now() - a); n.push(d.length); px.push(d.reduce((z, v) => z + 4 * v[2] * v[3], 0)); }
  const q = (a, t) => a.sort((x, y) => x - y)[Math.floor(a.length * t)];
  console.log(`${name}: ${q(ms, 0.5).toFixed(2)} ms typical, ${q(ms, 0.95).toFixed(2)} ms slowest 5%, ${q(n, 0.95)} marks, ${(q(px, 0.95) / 1e6).toFixed(1)} million pixels`);
}
