// node test/run.cjs [part]  Parts: draw, layers, input, keep, ui, wet, wetlayers, wetkeep. Each uses its own browser, so they can run side by side.
const L = require('./lib.cjs'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const part = process.argv[2], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artapp-'));
const fresh = async p => { await p.waitForSelector('#gallery:not([hidden])'); await p.evaluate(() => { artapp.app.settings.tips = true; return artapp.newDoc(1000, 800); }); await p.waitForFunction(() => !!artapp.doc && !document.getElementById('dlg').open); };
const undo = p => p.evaluate(() => artapp.app.undo()), redo = p => p.evaluate(() => artapp.app.redo());
const ink = (p, o) => p.evaluate(async o => { const px = await artapp.engine.pixels(o.w, o.h, { origin: [o.x, o.y], clear: true }); let s = 0; for (let i = 3; i < px.length; i += 4) s += px[i]; return s / (px.length / 4) / 255; }, o);
let n = 0; const ok = (v, t) => { assert(v, t); n++; console.log('  ok', t); };
const line = L.line;
// Watercolour helpers. Time is stepped by hand, because the pretend graphics chip is slow.
const small = async p => { await p.waitForSelector('#gallery:not([hidden])'); await p.evaluate(() => { artapp.settings.tips = true; return artapp.newDoc(480, 240); }); await p.waitForFunction(() => !!artapp.doc && !document.getElementById('dlg').open); };
const wash = async (p, id, color, pts, o = {}) => { await p.evaluate(([id, color, o]) => { artapp.setTool('water'); artapp.settings.water = id; artapp.settings.color = color; Object.assign(artapp.find(id), o); }, [id, color, o]); await L.pen(p, pts); };
const rest = p => p.evaluate(() => artapp.engine.wet?.rest()), run = (p, s) => p.evaluate(s => { for (let i = 0; i < s * 30; i++) artapp.engine.flow(4); }, s);
const rgb = (p, o) => p.evaluate(async o => { const px = await artapp.engine.pixels(o.w, o.h, { origin: [o.x, o.y] }), s = [0, 0, 0]; px.forEach((v, i) => { if (i % 4 < 3) s[i % 4] += v; }); return s.map(v => Math.round(v / (px.length / 4))); }, o);
const diff = p => p.evaluate(async () => { const b = await artapp.engine.pixels(480, 240, { n: 1 }); let m = 0; for (let i = 0; i < b.length; i++) m = Math.max(m, Math.abs(b[i] - window.keep[i])); return m; });

const parts = {
  async draw({ p }) {
    await fresh(p);
    const blank = await L.sum(p);
    await L.pen(p, line(100, 100, 500, 140, .1, .7), { slow: 8 }); const one = await L.sum(p);
    await L.pen(p, line(100, 200, 700, 600, .5, .5, .42)); const two = await L.sum(p);
    ok(blank !== one && one !== two, 'strokes change the picture');
    await undo(p); ok(await L.sum(p) === one, 'undo gives back exactly the earlier picture');
    await undo(p); ok(await L.sum(p) === blank, 'undo reaches the blank page');
    await redo(p); await redo(p); ok(await L.sum(p) === two, 'redo gives back exactly the later picture');
    const before = await ink(p, { x: 300, y: 330, w: 200, h: 140 });
    await p.evaluate(() => { artapp.app.settings.eraser = 'hard'; document.getElementById('eraser').click(); });
    for (let i = 0; i < 8; i++) await L.pen(p, line(280, 330 + i * 20, 520, 330 + i * 20, .8, .8));
    const after = await ink(p, { x: 310, y: 350, w: 180, h: 100 }); console.log('  ink before and after erasing', before, after);
    ok(before > .02 && after < .002, 'hard eraser clears to nothing');
    await p.evaluate(() => document.getElementById('pencil').click());
    // The live stroke and the finished stroke must look the same, or the line would jump when the Pencil lifts.
    await L.pen(p, line(100, 60, 500, 90, .3, .7), { keep: true });
    const jump = await p.evaluate(async () => { const { engine: e, doc: d, input } = artapp, grab = async () => { const t = e.tex(d.w, d.h, 'rgba8unorm'), enc = e.dev.createCommandEncoder(); if (e.live) e.resolve(enc); e.showPass(enc, 'file', t.v, e.uni(e.showData({ a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 }, 1, { n: 1 })), false); const b = e.dev.createBuffer({ size: 4096 * d.h, usage: 9 }); enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: 4096 }, [d.w, d.h]); e.dev.queue.submit([enc.finish()]); await b.mapAsync(1); return new Uint8Array(b.getMappedRange()).slice(); };
      input.frame(); const a = await grab(); input.finish(false); const b = await grab(); let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; });
    ok(jump <= 3, `the line does not change when the pen lifts (largest change ${jump} of 255)`);
    // Brush and paper texture, on and off separately. Roughness is how uneven the shading is inside one flat patch.
    const rough = {};
    for (const [g, q] of [[1, 1], [1, 0], [0, 1], [0, 0]]) {
      await p.evaluate(([g, q]) => { artapp.engine.clearLayer(); artapp.app.brush().grainOn = !!g; artapp.engine.setPaper({ ...artapp.engine.paper, on: !!q }); }, [g, q]);
      for (let i = 0; i < 16; i++) await L.pen(p, line(100, 300 + i * 8, 400, 300 + i * 8, .45, .45, .42, 30));
      rough[`${g}${q}`] = await p.evaluate(async () => { const px = await artapp.engine.pixels(120, 40, { origin: [190, 350], clear: true }); let d = 0, k = 0; for (let y = 0; y < 40; y++) for (let x = 1; x < 120; x++) { const i = (y * 120 + x) * 4 + 3; d += Math.abs(px[i] - px[i - 4]); k++; } return d / k; });
    }
    console.log('  roughness (brush, paper):', JSON.stringify(rough));
    ok(rough['00'] < 1.5 && rough['10'] > 4 && rough['01'] > 4 && rough['11'] > 4, 'brush texture and paper texture work separately');
  },
  async layers({ p }) {
    await fresh(p);
    const E = f => p.evaluate(f), sums = [await L.sum(p)], snap = async () => sums.push(await L.sum(p));
    await L.pen(p, line(100, 100, 600, 500, .6, .6, .42)); await snap();
    await E(() => { artapp.app.settings.color = [.8, .2, .1]; artapp.engine.addLayer('Layer 2'); });
    ok(await L.sum(p) === sums[1], 'an empty layer changes nothing'); await snap();
    await L.pen(p, line(600, 100, 100, 500, .6, .6, .42)); await snap();
    await E(() => artapp.engine.setOpacity(artapp.engine.layer, 1, .5)); await snap(); ok(sums[4] !== sums[3], 'layer opacity shows');
    await E(() => artapp.engine.moveLayer(-1)); await snap(); ok(sums[5] !== sums[4], 'layer order shows');
    await E(() => artapp.engine.duplicateLayer()); await snap();
    await E(() => artapp.engine.deleteLayer()); await snap(); ok(sums[7] === sums[5], 'copy then delete returns to the same picture');
    await E(() => artapp.engine.moveLayer(1)); await snap(); ok(sums[8] === sums[4], 'moving back restores the picture');
    const a = await E(async () => [...await artapp.engine.pixels(1000, 800, { n: 1 })]);
    await E(() => artapp.engine.mergeDown()); await snap();
    const b = await E(async () => [...await artapp.engine.pixels(1000, 800, { n: 1 })]);
    let worst = 0; for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    ok(worst <= 1 && await E(() => artapp.engine.layers.length) === 1, 'merging keeps the look');
    await E(() => artapp.engine.clearLayer()); await snap(); ok(sums[10] === sums[0], 'clear empties the layer');
    for (let i = 9; i >= 0; i--) { await undo(p); assert.equal(await L.sum(p), sums[i], 'undo step ' + i); }
    ok(true, 'every layer step undoes exactly');
    for (let i = 1; i <= 10; i++) { await redo(p); assert.equal(await L.sum(p), sums[i], 'redo step ' + i); }
    ok(true, 'every layer step redoes exactly');
    ok(await E(() => { while (artapp.engine.addLayer('x')); return artapp.engine.layers.length === artapp.engine.limit; }), 'the layer limit holds');
  },
  async input({ p }) {
    await fresh(p);
    const blank = await L.sum(p);
    const fingers = (list, moves, up = true) => p.evaluate(async ({ list, moves, up }) => {
      const c = document.getElementById('c'), ev = (n, f, x, y) => c.dispatchEvent(new PointerEvent(n, { pointerId: f, pointerType: 'touch', clientX: x, clientY: y, width: 30, height: 30, pressure: .5, button: 0, buttons: 1, bubbles: true, cancelable: true }));
      list.forEach(([f, x, y]) => ev('pointerdown', f, x, y));
      for (const m of moves) { m.forEach(([f, x, y]) => ev('pointermove', f, x, y)); await new Promise(requestAnimationFrame); }
      const last = moves.at(-1) || list; if (up) last.forEach(([f, x, y]) => ev('pointerup', f, x, y));
    }, { list, moves, up });
    await L.pen(p, line(100, 100, 500, 140, .5, .7)); const one = await L.sum(p);
    ok(await p.evaluate(() => artapp.app.settings.finger) === false, 'using a pen turns finger drawing off');
    await p.waitForTimeout(260);
    await fingers([[21, 300, 400]], [[[21, 380, 480]], [[21, 450, 500]]]); ok(await L.sum(p) === one, 'a resting finger does not draw');
    await fingers([[21, 300, 400], [22, 400, 400]], []); ok(await L.sum(p) === blank, 'two-finger tap undoes');
    await fingers([[21, 300, 400], [22, 400, 400], [23, 500, 400]], []); ok(await L.sum(p) === one, 'three-finger tap redoes');
    const v0 = await p.evaluate(() => artapp.view.s);
    await fingers([[21, 300, 400], [22, 400, 400]], [[[21, 280, 400], [22, 420, 400]], [[21, 250, 400], [22, 450, 400]], [[21, 200, 400], [22, 500, 400]]]);
    const v1 = await p.evaluate(() => artapp.view.s);
    ok(v1 / v0 > 2 && await L.sum(p) === one, 'pinch zooms and is not taken for a tap');
    await fingers([[21, 400, 300], [22, 400, 500]], [[[21, 420, 300], [22, 380, 500]], [[21, 480, 320], [22, 320, 480]], [[21, 500, 400], [22, 300, 400]]]);
    ok(Math.abs(await p.evaluate(() => artapp.view.r)) > .8, 'twisting turns the paper');
    ok(await p.evaluate(() => { const v = artapp.view, [x, y] = v.toDoc(...v.toScreen(123, 456)); return Math.hypot(x - 123, y - 456) < .001; }), 'positions stay true while turned');
    await L.pen(p, line(300, 300, 500, 300, .7, .7), {}); ok(await ink(p, { x: 320, y: 290, w: 160, h: 20 }) > .05, 'drawing lands in the right place while turned');
    // a hand resting on the screen during a stroke
    const n0 = await p.evaluate(() => artapp.engine.undoStack.length);
    await L.pen(p, line(200, 600, 300, 600, .5, .5), { keep: true }); await fingers([[31, 500, 700], [32, 560, 720]], []); await p.waitForTimeout(20);
    ok(await p.evaluate(() => !!artapp.input.stroke), 'a hand touching down does not stop a pencil stroke');
    await p.evaluate(() => artapp.input.finish(false)); ok(await p.evaluate(() => artapp.engine.undoStack.length) === n0 + 1, 'and does not trigger undo');
    await p.evaluate(() => { artapp.app.settings.finger = true; }); await p.waitForTimeout(260);
    const s = await L.sum(p); await fingers([[21, 300, 400]], [[[21, 380, 480]], [[21, 450, 500]]]); ok(await L.sum(p) !== s, 'finger drawing works when switched on');
    const s2 = await L.sum(p); await p.waitForTimeout(30); await fingers([[21, 300, 400]], [[[21, 330, 430]]], false); await fingers([[22, 500, 400]], [[[21, 360, 460], [22, 560, 400]]]); ok(await L.sum(p) === s2, 'a second finger turns drawing into zooming, leaving no mark');
    await p.keyboard.press('0'); await p.keyboard.press('Control+z'); ok(await L.sum(p) === s, 'Ctrl+Z undoes');
    await p.evaluate(() => { artapp.app.settings.color = [1, 0, 0]; }); await p.keyboard.press('i'); await L.pen(p, [[900, 700, .5], [900, 700, .5]]); await p.waitForTimeout(300);
    ok(await p.evaluate(() => artapp.app.settings.color.every(v => v > .85) && artapp.app.tool() === 'pencil'), 'the colour picker reads the paper and goes back to the pencil');
    const h = await p.locator('#hold').boundingBox(); await p.mouse.move(h.x + 38, h.y + 38); await p.mouse.down(); ok(await p.evaluate(() => artapp.app.brush().kind) === 'eraser', 'holding the button erases'); await p.mouse.up(); ok(await p.evaluate(() => artapp.app.brush().kind) === 'pencil', 'letting go returns to the pencil');
  },
  async keep({ p, ctx, url, reopen }) {
    await fresh(p);
    await L.pen(p, line(100, 100, 900, 700, .3, .8, .42)); await p.evaluate(() => artapp.engine.addLayer('Layer 2')); await L.pen(p, line(100, 700, 900, 100, .5, .5));
    const s = await L.sum(p); await p.waitForTimeout(1200);
    ({ p, ctx } = await reopen()); // kills the browser outright
    await p.waitForFunction(() => !!artapp.doc); ok(await L.sum(p) === s, 'a killed app reopens the same drawing, pixel for pixel');
    ok(await p.evaluate(() => artapp.engine.layers.length) === 2, 'layers come back');
    await p.evaluate(() => { artapp.app.settings.tips = true; document.getElementById('dlg').close(); });
    await L.pen(p, line(500, 50, 500, 750, .5, .5)); const s2 = await L.sum(p); await p.waitForTimeout(700);
    await p.evaluate(() => artapp.engine.dev.destroy()); await p.evaluate(() => { const e = artapp.engine; if (!e.dead) { e.dead = true; e.onlost('test'); } });
    await p.waitForFunction(() => !artapp.engine.dead && artapp.doc && artapp.app.ready()); await p.waitForTimeout(300); ok(await L.sum(p) === s2, 'losing the graphics chip loses nothing');
    const id = await p.evaluate(() => artapp.doc.id);
    const other = await L.page(ctx, url); await other.waitForTimeout(1500); ok(await other.evaluate(() => !artapp.doc), 'the same drawing cannot be open twice'); await other.close();
    await p.evaluate(() => artapp.closeDoc()); await p.waitForSelector('.card img[src]');
    const same = await p.evaluate(async id => { const b = await artapp.store.backup(id), d = await artapp.store.restore(new File([b], 'x.artapp')); await artapp.openDoc(d.id); return b.size; }, id);
    ok(await L.sum(p) === s2, `a backup file opens as the same drawing (${Math.round(same / 1024)} KB)`);
    await p.evaluate(() => artapp.closeDoc());
    ok(await p.evaluate(async () => { try { await artapp.store.restore(new File(['nope nope nope nope'], 'x')); return false; } catch (e) { return /damaged/.test(e.message); } }), 'a wrong file is refused');
    ok(await p.evaluate(async id => { await artapp.store.remove(id); let k = 0; await artapp.store.eachTile(id, () => k++); return k === 0 && (await artapp.store.list()).length === 1; }, id), 'removing a drawing removes its data');
    await p.evaluate(() => navigator.serviceWorker.ready); await ctx.setOffline(true); await p.reload(); await p.waitForFunction(() => window.artapp && artapp.engine); ok(true, 'the app opens without a connection'); await ctx.setOffline(false);
  },
  async wet({ p }) {
    await small(p); const blank = await L.sum(p);
    await wash(p, 'round', [.16, .3, .62], line(60, 80, 400, 90, .5, .8)); await rest(p); const one = await L.sum(p);
    await wash(p, 'round', [.8, .2, .2], line(200, 30, 200, 200, .7, .7)); await rest(p); const two = await L.sum(p);
    ok(blank !== one && one !== two, 'washes change the picture');
    const mix = await rgb(p, { x: 195, y: 80, w: 10, h: 10 }), blue = await rgb(p, { x: 330, y: 80, w: 10, h: 10 }), red = await rgb(p, { x: 195, y: 165, w: 10, h: 10 });
    ok(mix[1] < blue[1] && mix[1] < red[1], 'colours mix by filtering light, so the overlap is darker than either');
    await undo(p); await rest(p); ok(await L.sum(p) === one, 'undo takes back one wash exactly');
    await redo(p); await rest(p); ok(await L.sum(p) === two, 'redo brings it back exactly');
    await p.evaluate(() => artapp.engine.dry()); ok(await L.sum(p) === two && await p.evaluate(() => !artapp.engine.wet.own), 'drying does not change the picture');
    await undo(p); ok(await L.sum(p) === two && await p.evaluate(() => !!artapp.engine.wet.own), 'undoing the drying makes it wet again');
    await undo(p); await undo(p); ok(await L.sum(p) === blank, 'undo reaches the blank page');
    await redo(p); await redo(p); await redo(p); ok(await L.sum(p) === two, 'and redo returns to the dried picture');
    await L.pen(p, line(60, 200, 300, 200, .5, .5), { keep: true }); await p.evaluate(() => artapp.input.finish(true)); await rest(p); ok(await L.sum(p) === two, 'a cancelled wash leaves no mark');
    // even film, dark rim, then a glaze over dry paint against a stroke into wet paint
    await p.evaluate(() => { artapp.engine.clearLayer(); artapp.engine.setPaper({ ...artapp.engine.paper, on: false }); });
    await wash(p, 'round', [.16, .3, .62], line(60, 100, 420, 100, .7, .7), { size: 90 }); await run(p, 5); await rest(p);
    const row = await p.evaluate(async () => { const px = await artapp.engine.pixels(1, 200, { origin: [240, 0], clear: true }); return Array.from({ length: 200 }, (_, y) => px[y * 4 + 3]); });
    const mid = row.slice(85, 115).reduce((a, b) => a + b) / 30, rim = Math.max(...row); console.log('  middle and rim', mid.toFixed(0), rim); ok(rim > mid * 1.15, 'a drying wash leaves a darker rim');
    const soft = async () => { await wash(p, 'round', [.8, .2, .2], line(240, 60, 240, 140, .7, .7), { size: 40 }); await run(p, 3); await rest(p); const px = await p.evaluate(async () => [...await artapp.engine.pixels(160, 1, { origin: [160, 100] })]); let m = 0; for (let i = 1; i < 160; i++) m = Math.max(m, Math.abs(px[i * 4 + 1] - px[i * 4 - 3])); return m; };
    const wetEdge = await soft(); await undo(p); await p.evaluate(() => artapp.engine.dry()); const dryEdge = await soft(); console.log('  steepest step, into wet and over dry', wetEdge, dryEdge); ok(dryEdge > wetEdge * 1.8, 'paint bleeds into wet paint and keeps its edge over dry paint');
    const before = await rgb(p, { x: 235, y: 95, w: 10, h: 10 }); await wash(p, 'lift', [0, 0, 0], line(240, 60, 240, 140, .9, .9), { size: 60 }); await rest(p); const lifted = await rgb(p, { x: 235, y: 95, w: 10, h: 10 }); ok(lifted[1] > before[1] + 15, 'lifting takes wet paint off');
    await run(p, 9); ok(await p.evaluate(() => !artapp.engine.wet.busy), 'the water comes to rest');
    // Brush and paper texture, on and off separately
    const rough = {};
    for (const [g, q] of [[1, 1], [1, 0], [0, 1], [0, 0]]) {
      await p.evaluate(q => { artapp.engine.clearLayer(); artapp.engine.setPaper({ ...artapp.engine.paper, on: !!q }); }, q);
      await wash(p, 'round', [.16, .3, .62], line(60, 100, 420, 100, .7, .7), { size: 90, water: .15, grainOn: !!g, grain: .7 }); await rest(p);
      rough[`${g}${q}`] = await p.evaluate(async () => { const px = await artapp.engine.pixels(300, 60, { origin: [90, 70], clear: true }); let d = 0, k = 0; for (let y = 0; y < 60; y++) for (let x = 1; x < 300; x++) { const i = (y * 300 + x) * 4 + 3; d += Math.abs(px[i] - px[i - 4]); k++; } return d / k; });
    }
    console.log('  roughness (brush, paper):', JSON.stringify(rough)); ok(rough['00'] < 1.5 && rough['10'] > 4 && rough['01'] > 4 && rough['11'] > 4, 'brush texture and paper texture work separately in watercolour');
  },
  async wetlayers({ p }) {
    await small(p); const E = f => p.evaluate(f);
    await E(() => { artapp.setTool('pencil'); artapp.settings.pencil = '8b'; artapp.settings.color = [.1, .1, .1]; });
    for (let i = 0; i < 4; i++) await L.pen(p, line(60, 100 + i * 4, 420, 100 + i * 4, .9, .9));
    const lead = await rgb(p, { x: 230, y: 102, w: 20, h: 8 }); await E(() => artapp.engine.addLayer('Layer 2'));
    await wash(p, 'round', [.95, .8, .1], line(240, 30, 240, 200, .8, .8), { size: 90, opacity: 1 }); await rest(p);
    const under = await rgb(p, { x: 230, y: 102, w: 20, h: 8 }); console.log('  pencil before and under yellow', lead, under);
    ok(under.every((v, i) => v <= lead[i] + 2) && await E(() => artapp.engine.layer.blend === 'multiply'), 'pencil on the layer below shows through a wash');
    const a = await L.sum(p); await E(() => { artapp.engine.active = 0; artapp.engine.compose(); });
    await E(async () => { window.keep = await artapp.engine.pixels(480, 240, { n: 1 }); artapp.engine.active = 1; artapp.engine.compose(); });
    ok(await diff(p) <= 1, 'the picture is the same whichever layer is chosen');
    await E(() => artapp.setTool('pencil')); const n0 = await E(() => artapp.engine.undoStack.length); await L.pen(p, line(60, 60, 420, 60, .8, .8));
    ok(await E(() => !artapp.engine.wet.own) && await E(() => artapp.engine.undoStack.length) === n0 + 1, 'pencil on a wet layer dries it first, as one undo step');
    await undo(p); await rest(p); ok(await L.sum(p) === a && await E(() => !!artapp.engine.wet.own), 'which undo takes back exactly');
    await L.pen(p, line(60, 60, 420, 60, .8, .8), { keep: true }); await E(() => artapp.input.finish(true)); await rest(p); ok(await L.sum(p) === a && await E(() => !!artapp.engine.wet.own), 'cancelling a pencil stroke leaves the paint wet');
    await E(() => artapp.engine.duplicateLayer()); await undo(p); await rest(p); ok(await L.sum(p) === a, 'copying a wet layer undoes');
    await E(async () => { window.keep = await artapp.engine.pixels(480, 240, { n: 1 }); artapp.engine.mergeDown(); }); const m = await diff(p); console.log('  largest change on merging', m); ok(m <= 10 && await E(() => artapp.engine.layers.length) === 1, 'merging a wet see-through layer keeps the look');
    await undo(p); await rest(p); ok(await L.sum(p) === a, 'and undoes exactly');
    await E(() => artapp.engine.deleteLayer()); await undo(p); await rest(p); ok(await L.sum(p) === a, 'deleting a wet layer undoes, also after an undone merge');
    await E(() => { artapp.engine.active = 0; artapp.engine.compose(); }); await wash(p, 'round', [.2, .5, .3], line(60, 200, 420, 200, .5, .5)); ok(await E(() => artapp.engine.wet.own.layer === artapp.engine.layers[0]), 'painting on another layer moves the wet paint there');
    await rest(p); await undo(p); await rest(p); ok(await L.sum(p) === a, 'and undo gives back the first wet layer');
  },
  async wetkeep({ p, reopen }) {
    await small(p);
    await wash(p, 'round', [.16, .3, .62], line(60, 80, 400, 90, .5, .8)); await p.evaluate(() => artapp.engine.dry());
    await wash(p, 'mop', [.8, .2, .2], line(200, 40, 260, 200, .7, .7), { size: 90 }); await rest(p); await p.evaluate(() => artapp.saveNow());
    const s = await p.evaluate(async () => [...await artapp.engine.pixels(480, 240, { n: 1 })]);
    ({ p } = await reopen()); await p.waitForFunction(() => !!artapp.doc); await p.evaluate(s => { window.keep = s; document.getElementById('dlg').close(); }, s);
    ok(await diff(p) <= 1 && await p.evaluate(() => !!artapp.engine.wet?.own && artapp.engine.layer.blend === 'multiply'), 'a killed app reopens with the paint still wet and looking the same');
    await wash(p, 'round', [.95, .8, .1], line(100, 160, 400, 160, .7, .7)); await rest(p); await undo(p); await rest(p); ok(await diff(p) <= 1, 'and you can carry on painting and undo');
    await p.evaluate(async () => { artapp.engine.dry(); await artapp.saveNow(); }); const keys = await p.evaluate(async () => { const l = new Set(); await artapp.store.eachTile(artapp.doc.id, k => l.add(k)); return [...l]; });
    ok(keys.length === 1 && keys[0][0] !== '~', 'drying clears the saved wet paint');
    await undo(p); await rest(p); await p.evaluate(() => artapp.saveNow());
    const same = await p.evaluate(async () => { const id = artapp.doc.id; await artapp.closeDoc(); const b = await artapp.store.backup(id), d = await artapp.store.restore(new File([b], 'x.artapp')); await artapp.openDoc(d.id); return !!artapp.engine.wet?.own; });
    ok(same && await diff(p) <= 1, 'a backup file keeps the paint wet');
    await p.evaluate(() => artapp.engine.dev.destroy()); await p.evaluate(() => { const e = artapp.engine; if (!e.dead) { e.dead = true; e.onlost('test'); } }); await p.waitForFunction(() => !artapp.engine.dead && artapp.doc && artapp.app.ready()); await p.waitForTimeout(300); ok(await diff(p) <= 1, 'losing the graphics chip loses no wet paint');
  },
  async ui({ p }) {
    await p.waitForSelector('#gallery:not([hidden])'); await p.click('text=New drawing'); await p.waitForSelector('#dlg[open]'); await p.click('#dlg .main');
    for (let i = 0; i < 10; i++) await L.pen(p, line(700, 500 + i * 30, 1900, 520 + i * 30, .2, .6, .42));
    const shot = async name => { await p.waitForTimeout(350); // the graphics canvas is blank in headless screenshots, so lay the real pixels under the tools
      await p.evaluate(async () => { document.getElementById('under')?.remove(); const { engine: e, view: v, doc: d } = artapp; if (!d) return; const w = Math.round(d.w * v.s), h = Math.round(d.h * v.s), px = await e.pixels(w, h, { k: v.s }), c = document.createElement('canvas'); c.id = 'under'; c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0); c.style.cssText = `position:fixed;left:${v.x / artapp.app.dpr}px;top:${v.y / artapp.app.dpr}px;width:${w / artapp.app.dpr}px;pointer-events:none`; document.getElementById('c').after(c); document.getElementById('c').style.opacity = 0; });
      await p.screenshot({ path: path.join(process.env.SHOTS || dir, name + '.png') }); };
    await shot('draw');
    await p.click('#pencil'); await shot('brush');
    await p.click('#water'); await p.evaluate(() => { artapp.settings.color = [.16, .3, .62]; }); await L.pen(p, line(800, 1300, 1900, 1350, .5, .9)); await run(p, .6); await rest(p);
    ok(await p.isVisible('#dry'), 'the Dry button appears while paint is wet'); await p.click('#water'); await p.waitForTimeout(100); await p.waitForFunction(() => { const c = [...document.querySelectorAll('.brush canvas')].at(-1); return c.getContext('2d').getImageData(200, 50, 1, 1).data[3] > 0; }, null, { timeout: 60000 }); await shot('water'); await p.click('#dry'); ok(await p.isHidden('#dry'), 'and goes once the layer is dry'); await p.click('#pencil'); await p.click('#swatch'); await shot('color'); await p.click('#paper'); await shot('paper');
    await p.click('#layers'); await p.click('text=Add layer'); await shot('layers'); await p.click('#more'); await shot('more');
    await p.click('#share'); await p.waitForSelector('#dlg button.main:not([disabled])'); await shot('share');
    for (const [t, sig] of [['PNG', '89504e47'], ['JPEG', 'ffd8ff'], ['ArtApp file', '41525441']]) { await p.click(`#dlg .seg >> text="${t}"`); await p.waitForFunction(() => document.querySelector('#dlg .main').disabled); await p.waitForSelector('#dlg button.main:not([disabled])'); const [d] = await Promise.all([p.waitForEvent('download'), p.click('#dlg .main')]); const f = await d.path(); ok(fs.readFileSync(f).toString('hex').startsWith(sig), `${t} saves as ${d.suggestedFilename()} (${Math.round(fs.statSync(f).size / 1024)} KB)`); await p.click('#share'); await p.waitForSelector('#dlg button.main:not([disabled])'); }
    await p.keyboard.press('Escape'); await p.click('#home'); await p.waitForSelector('.card img[src]'); await shot('gallery');
    await p.click('[aria-label^="More for"]'); await p.click('text=Make a copy'); await p.waitForFunction(() => document.querySelectorAll('.card').length === 2);
    await p.click('[aria-label^="More for"]'); await p.click('#dlg >> text=Delete'); await p.waitForFunction(() => document.querySelectorAll('.card').length === 1);
    await p.click('text=Recently deleted'); await p.click('text=Put back'); await p.waitForFunction(() => document.querySelectorAll('.card').length === 2); ok(true, 'copy, delete and put back');
  },
};
(async () => {
  const s = await L.serve(), url = `http://localhost:${s.address().port}/`;
  let ctx = await L.browser(dir), p = await L.page(ctx, url), code = 0;
  const reopen = async () => { const { execSync } = require('child_process'); try { execSync(`pkill -9 -f -- --user-data-dir=${dir}`); } catch {} await new Promise(r => setTimeout(r, 500)); for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) fs.rmSync(path.join(dir, f), { force: true }); ctx = await L.browser(dir); p = await L.page(ctx, url); return { p, ctx }; };
  p.setDefaultTimeout(20000);
  try { await parts[part]({ p, ctx, url, reopen }); assert.deepEqual(p.errors.filter(e => !/device (was )?(destroyed|lost)/i.test(e)), []); console.log(part, 'passed', n); } catch (e) { code = 1; console.log(part, 'FAILED', e.message, p.errors); }
  await ctx.close().catch(() => {}); s.close(); process.exit(code);
})();
