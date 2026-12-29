// node test/run.cjs [part]  Parts: draw, layers, input, keep, ui, wet, wetlayers, wetkeep, wetedge, stack, select, files, cloud, onedrive, pcfolder, desk, desktools, guides, symmetry, snap, perspective, dry, smudge, editor, brushes, adjust, liquify, many. Each uses its own browser, so they can run side by side.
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

// Like waitForFunction, for checks that have to wait for an answer themselves.
const until = async (p, f) => { for (let i = 0; i < 100; i++) { if (await p.evaluate(f)) return; await new Promise(r => setTimeout(r, 100)); } throw new Error('gave up waiting for ' + f); };
async function cloudTest({ p, ctx, url }, service) {
  const C = await require('./clouds.cjs').start(), google = service === 'google';
  const aim = p => p.evaluate(async ([u, s]) => { const m = await import('/js/cloud.js'); Object.assign(m.hosts, { google: u, googleSign: u + '/gsign', graph: u + '/graph', ms: u + '/ms' }); window.M = m; m.cloud.setClientId(s, s === 'google' ? '1-a.apps.googleusercontent.com' : '00000000-0000-0000-0000-000000000000'); }, [C.url, service]);
  const join = async (p, first) => {
    await p.click(await p.isVisible('#gcloud') ? '#gcloud' : '#cloud'); await p.click(`#dlg >> text="${google ? 'Google Drive' : 'OneDrive'}"`); if (google) await p.click('#dlg >> text="Choose one of my folders"'); await p.click(`#dlg >> text="${google ? 'Choose on Google' : 'Sign in'}"`);
    if (!google) { await p.click('#dlg >> text="My art"'); await p.waitForSelector('#dlg >> text="No folders inside this one."', first ? {} : { state: 'attached' }).catch(() => {}); await p.click('#dlg >> text="Save here"'); }
    await until(p, async () => artapp.cloud.on && !(await artapp.cloud.waiting())); await idle(p); await p.evaluate(() => document.getElementById('dlg').close());
  };
  const idle = p => p.waitForFunction(() => artapp.cloud.status === 'idle'), work = () => [...C.files.values()].filter(f => /\.artapp$/.test(f.name)), top = () => [...C.files.values()].filter(f => f.parent === C.folder.id && !f.dir);
  await small(p); await aim(p); await L.pen(p, line(60, 60, 400, 180, .8, .8)); const one = await L.sum(p); await join(p, true);
  ok(work().length === 1, 'signing in and choosing a folder uploads the open drawing'); await p.evaluate(() => artapp.closeDoc()); await until(p, async () => !(await artapp.store.extra.keys('out/')).length && !artapp.cloud.jobs.some(j => ['waiting', 'making', 'sending'].includes(j.state))); await idle(p);
  ok(top().some(f => f.name.endsWith('.psd') && f.data.toString('latin1', 0, 4) === '8BPS'), 'closing it puts a PSD in the chosen folder'); const rev = work()[0].rev; await p.evaluate(() => artapp.sync()); ok(work()[0].rev === rev, 'an unchanged drawing is not sent again');
  // the other device
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'artapp-')), ctx2 = await L.browser(dir2), q = await L.page(ctx2, url); q.setDefaultTimeout(20000);
  await q.waitForSelector('#gallery:not([hidden])'); await aim(q); await q.evaluate(() => { artapp.settings.tips = true; }); await join(q, false);
  await q.click('text=Tap to get it'); await q.waitForFunction(() => !!artapp.doc && artapp.app.ready()); ok(await L.sum(q) === one, 'the other device opens the same drawing, pixel for pixel');
  await L.pen(q, line(60, 200, 400, 200, .8, .8)); const two = await L.sum(q); await q.evaluate(() => artapp.closeDoc()); await until(q, async () => !(await artapp.cloud.waiting())); await idle(q);
  await p.evaluate(() => artapp.sync()); const id = await p.evaluate(async () => (await artapp.store.list())[0].id); await p.evaluate(id => artapp.openDoc(id), id); ok(await L.sum(p) === two, 'its changes come back to the first device');
  // the connection goes
  C.down = true; await L.pen(p, line(240, 20, 240, 220, .8, .8)); const three = await L.sum(p); await p.evaluate(() => artapp.closeDoc()); await p.evaluate(() => artapp.sync()); await until(p, async () => artapp.cloud.status === 'offline' && await artapp.cloud.waiting() === 1); ok(true, 'with no connection the drawing waits on the device');
  C.down = false; const kept = work()[0].data; C.dropUploads = 1e9; await p.evaluate(() => artapp.sync()); ok(work()[0].data === kept && C.dropUploads < 1e9, 'a connection lost in the middle of an upload leaves the old file whole'); C.dropUploads = 0; await p.evaluate(() => artapp.sync()); ok(await p.evaluate(() => artapp.cloud.waiting()) === 0 && work()[0].data !== kept, 'and the next try finishes it');
  // changed in both places before either could sync
  await q.evaluate(async () => { const d = (await artapp.store.list())[0]; artapp.cloud.also = []; await artapp.openDoc(d.id); }); await L.pen(q, line(20, 20, 60, 220, .8, .8)); const four = await L.sum(q); await q.evaluate(() => artapp.closeDoc()); await q.waitForFunction(() => artapp.cloud.status !== 'working'); await q.evaluate(() => artapp.sync());
  const looks = async p => { const ids = await p.evaluate(async () => (await artapp.store.list()).map(d => d.id)), out = []; for (const id of ids) { await p.evaluate(id => artapp.openDoc(id), id); out.push(await L.sum(p)); await p.evaluate(() => artapp.closeDoc()); } return out.sort().join(); };
  await q.waitForFunction(() => artapp.cloud.status !== 'working'); ok(await looks(q) === [three, four].sort().join() && work().length === 2, 'a drawing changed on both devices is kept twice, and nothing is lost'); await q.waitForFunction(() => artapp.cloud.status === 'idle');
  // the service goes quiet in the middle of an upload
  const D = f => p.evaluate(f); await D(() => { document.getElementById('dlg').close(); M.limits.quiet = M.limits.answer = 1500; }); C.hang = true;
  const id2 = await D(async () => (await artapp.store.list())[0].id); await p.evaluate(id => artapp.openDoc(id), id2); await L.pen(p, line(30, 120, 440, 130, .8, .8)); await p.click('#cloud'); await p.click('#dlg >> text="Save now"');
  await p.waitForSelector('#dlg >> text=/Uploading “/'); ok(await p.isVisible('#dlg .progress') && await p.isVisible('#dlg >> text="Close"') && /Drawing.*MB|Drawing.*Finishing/.test(await p.textContent('#dlg .jobs')), 'the window shows what is being saved, how far it is, and a way out'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace('.png', '-going.png') });
  await p.waitForSelector('#dlg >> text=/stopped answering/', { timeout: 15000 }); ok(await p.isEnabled('#dlg >> text="Save now"'), 'a service that stops answering is reported, not waited for'); C.hang = false; await D(() => { M.limits.quiet = 60000; M.limits.answer = 120000; });
  await p.click('#dlg >> text="Save now"'); await p.waitForSelector('#dlg >> text=/Everything is in your folder/'); ok(!(await p.isVisible('#dlg .progress')) && /DrawingSaved.*PSDSaved/.test(await p.textContent('#dlg .jobs')), 'and the next Save now finishes the drawing and its PSD'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace('.png', '-done.png') });
  const pngs = () => top().filter(f => f.name.endsWith('.png')).length; await p.click('#dlg >> text="PNG"').catch(() => {}); if (!await D(() => artapp.cloud.also.includes('png'))) await D(() => { artapp.cloud.also = [...artapp.cloud.also, 'png']; }); await p.click('#dlg >> text="Save now"'); await until(p, async () => artapp.cloud.jobs.some(j => j.what === 'png' && j.state === 'done')); ok(pngs() === 1, 'switching PNG on makes one for a drawing that was already saved');
  await D(() => { artapp.cloud.also = ['psd']; document.getElementById('dlg').close(); return artapp.closeDoc(); }); await idle(p);
  // sign-in runs out
  C.badToken = true; await p.evaluate(async () => { const m = JSON.parse(localStorage.getItem('artapp-cloud')); await artapp.sync(); }); ok(await p.evaluate(() => artapp.cloud.status) === 'signin' && await p.isVisible('text=Reconnect'), 'an expired sign-in asks for one tap to reconnect'); C.badToken = false;
  await p.click('#toast button'); await p.click('#dlg >> text="Reconnect"'); await p.click('#dlg >> text="Sign in"'); await p.waitForFunction(() => artapp.cloud.status === 'idle'); ok(true, 'and carries on');
  // a new permission no longer covers the folder: nothing goes astray, and choosing a folder again puts everything there
  await p.evaluate(() => document.getElementById('dlg').close()); const old = work(), n0 = C.files.size, hid = [...C.files.values()].filter(f => f.dir && f.name === 'ArtApp working files'); for (const f of hid) f.gone = true;
  await p.evaluate(() => artapp.sync()); ok(await p.evaluate(() => artapp.cloud.status) === 'lost' && C.files.size === n0 && await p.isVisible('text=Choose folder'), 'a folder that cannot be reached is noticed, and nothing is sent astray');
  await p.click('#toast button'); await p.click('#dlg >> text="Choose the folder again"'); if (google) await p.click('#dlg >> text="Choose one of my folders"'); await p.click(`#dlg >> text="${google ? 'Choose on Google' : 'Sign in'}"`); if (!google) { await p.click('#dlg >> text="My art"'); await p.waitForSelector('#dlg >> text="No folders inside this one."'); await p.click('#dlg >> text="Save here"'); }
  await until(p, async () => artapp.cloud.status === 'idle' && !(await artapp.cloud.waiting())); const have = await p.evaluate(async () => (await artapp.store.list()).filter(d => !d.deleted).length); ok(work().filter(f => !old.includes(f)).length === have && work().filter(f => old.includes(f)).length === old.length, 'and choosing it again uploads every drawing, leaving the earlier copies');
  if (google) { C.apiOff = true; await p.evaluate(() => artapp.sync()); ok(/switched off/.test(await p.evaluate(() => artapp.cloud.note)), 'a Google project without the Drive API says so'); C.apiOff = false; }
  if (google) { // no folder comes back, and the code has to be copied by hand
    await p.evaluate(() => { M.disconnect(); document.getElementById('dlg').close(); }); C.noPick = true; await p.click('#gcloud'); await p.click('#dlg >> text="Google Drive"'); await p.click('#dlg >> text="Choose one of my folders"'); await p.click('text=Choose on Google'); await p.click('text=Make the folder'); await p.waitForFunction(() => artapp.cloud.on && artapp.cloud.folder.name === 'ArtApp'); ok(true, 'if Google passes on no folder, ArtApp makes its own');
    // ArtApp's own folder: straight away, and as the way out of Google's folder page
    const dirs = () => [...C.files.values()].filter(f => f.dir && f.name === 'ArtApp').length, before = dirs(); await p.evaluate(() => { M.disconnect(); document.getElementById('dlg').close(); }); await p.click('#gcloud'); await p.click('#dlg >> text="Google Drive"'); await p.click('text=Make an ArtApp folder'); await p.waitForFunction(() => artapp.cloud.on && artapp.cloud.folder.name === 'ArtApp'); ok(dirs() === before, 'ArtApp makes its own folder without Google\u2019s folder page, or finds the one it made before');
    await until(p, async () => artapp.cloud.status === 'idle'); await p.evaluate(() => { M.disconnect(); document.getElementById('dlg').close(); }); C.stuck = true; await p.click('#gcloud'); await p.click('#dlg >> text="Google Drive"'); await p.click('#dlg >> text="Choose one of my folders"'); await p.click('text=Choose on Google'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT }); await p.click('text=Can\u2019t choose a folder?'); await p.waitForFunction(() => artapp.cloud.on && artapp.cloud.folder.name === 'ArtApp'); C.stuck = false; ok(true, 'someone stuck on Google\u2019s folder page can still get saving');
    // changing to a folder picked on Google's page
    await until(p, async () => artapp.cloud.status === 'idle' && !artapp.cloud.jobs.some(M.busyJob)); if (!await p.isVisible('#dlg')) await p.click('#gcloud'); ok(/ArtApp made this folder/.test(await p.textContent('#dlg')) && (await p.getAttribute('#dlg .where a', 'href')).startsWith('https://drive.google.com/drive/folders/'), 'the window says when ArtApp made the folder, and opens it in Drive'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace('.png', '-where.png') });
    C.noPick = false; await p.click('#dlg >> text="Change folder"'); await p.click('#dlg >> text="Choose one of my folders"'); await p.click('text=Choose on Google'); await until(p, async () => artapp.cloud.folder.name === 'My art' && artapp.cloud.status === 'idle' && !(await artapp.cloud.waiting())); ok(!/ArtApp made this folder/.test(await p.textContent('#dlg')), 'and Change folder moves saving to the one picked');
    const got = await p.evaluate(async () => { await M.prepare('google'); window.open = u => { window.went = u; return null; }; const r = M.signIn(), state = new URL(went).searchParams.get('state'); let wrong = false; try { r.paste('rubbish'); } catch { wrong = true; } r.paste(btoa(JSON.stringify({ state, access_token: 'tok', expires_in: '60' }))); await r.done; return wrong; }); ok(got, 'a pasted code signs in, and a wrong one is refused');
  }
  p.errors = p.errors.filter(e => !/ERR_|Failed to load resource/.test(e)); assert.deepEqual(q.errors.filter(e => !/ERR_|Failed to load/.test(e)), []); await ctx2.close(); C.stop();
}
// The PC layout: real mouse and keys, in picture coordinates.
const hands = p => {
  const E = (f, a) => p.evaluate(f, a), key = k => p.keyboard.press(k), tool = () => E(() => artapp.tool), at = (x, y) => E(([x, y]) => artapp.view.toScreen(x, y).map(v => v / artapp.app.dpr), [x, y]);
  const drag = async (a, b, o = {}) => { const A = await at(...a), B = await at(...b); await p.mouse.move(...A); await p.mouse.down(o); for (let i = 1; i <= 12; i++) { await p.mouse.move(A[0] + (B[0] - A[0]) * i / 12, A[1] + (B[1] - A[1]) * i / 12); await p.waitForTimeout(8); } await p.mouse.up(o); };
  return { E, key, tool, at, drag };
};
// The top and bottom of the marks in a narrow upright strip.
const depth = p => (x, w = 4, from = 0) => p.evaluate(async ([x, w, from]) => { const px = await artapp.engine.pixels(w, 800, { origin: [x, 0], clear: true }); let lo = 1e9, hi = -1; for (let y = from; y < 800; y++) for (let i = 0; i < w; i++) if (px[(y * w + i) * 4 + 3] > 40) { lo = Math.min(lo, y); hi = Math.max(hi, y); } return [lo, hi]; }, [x, w, from]);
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
    ok(before > .012 && after < .002, 'hard eraser clears to nothing');
    await p.evaluate(() => document.getElementById('pencil').click());
    // The live stroke and the finished stroke must look the same, or the line would jump when the Pencil lifts.
    await p.evaluate(() => { artapp.settings.snapShape = false; }); // it would tidy the line while this test holds the pen still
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
    await p.keyboard.press('Control+0'); await p.keyboard.press('Control+z'); ok(await L.sum(p) === s, 'Ctrl+Z undoes');
    await p.evaluate(() => { artapp.app.settings.color = [1, 0, 0]; }); await p.keyboard.press('i'); await L.pen(p, [[900, 700, .5], [900, 700, .5]]); await p.waitForTimeout(300);
    ok(await p.evaluate(() => artapp.app.settings.color.every(v => v > .85) && artapp.app.tool() === 'pencil'), 'the colour picker reads the paper and goes back to the pencil');
    const h = await p.locator('#hold').boundingBox(); await p.mouse.move(h.x + 38, h.y + 38); await p.mouse.down(); ok(await p.evaluate(() => artapp.app.brush().kind) === 'eraser', 'holding the button erases'); await p.waitForTimeout(400); await p.mouse.up(); ok(await p.evaluate(() => artapp.app.brush().kind) === 'pencil', 'letting go returns to the pencil');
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
  async wetedge({ p, reopen }) {
    await small(p); const blue = [.16, .3, .62];
    await p.evaluate(() => { artapp.engine.setPaper({ ...artapp.engine.paper, on: false }); });
    // How dark the rim is against the middle, and how many pixels the edge takes to fade, down one column of a wash
    const edge = (p, x, y = 0, h = 240) => p.evaluate(async ([x, y, h]) => { let peak = 0, body = 0, fade = 0; for (let i = -6; i < 7; i++) { const px = await artapp.engine.pixels(1, h, { origin: [x + i * 2, y], clear: true }), a = Array.from({ length: h }, (_, j) => px[j * 4 + 3]), mid = a.slice(h / 2 - 6, h / 2 + 6).reduce((s, v) => s + v) / 12; peak += Math.max(...a); body += mid; fade += a.slice(0, h / 2).filter(v => v > mid * .1 && v < mid * .8).length; } return { rim: +(peak / body).toFixed(2), fade: +(fade / 13).toFixed(1) }; }, [x, y, h]);
    const got = {};
    for (const e of [0, .3, .6, 1]) { await p.evaluate(() => artapp.engine.clearLayer()); await wash(p, 'round', blue, line(80, 120, 400, 120, .7, .7), { size: 90, edge: e }); await run(p, 4); await rest(p); got[e] = await edge(p, 240); }
    console.log('  rim against middle, and fade in pixels:', JSON.stringify(got));
    ok(got[0].rim < 1.2 && got[0].rim < got[.3].rim && got[.3].rim < got[.6].rim && got[1].rim > got[.6].rim * 1.15, 'the rim gets darker all the way along the slider');
    ok(got[0].fade > got[.6].fade * 2, 'at the soft end the edge fades out instead of stopping');
    // Two strokes wet together, one soft and one strong
    await p.evaluate(() => artapp.engine.clearLayer());
    await wash(p, 'round', blue, line(60, 60, 420, 60, .7, .7), { size: 70, edge: 1 }); await wash(p, 'round', blue, line(60, 180, 420, 180, .7, .7), { size: 70, edge: 0 }); await wash(p, 'round', blue, line(420, 60, 420, 180, .7, .7), { size: 50, edge: .6 });
    await run(p, 3); await rest(p); const a = await edge(p, 200, 0, 120), b = await edge(p, 200, 120, 120); console.log('  strong and soft, joined while wet:', a, b);
    ok(a.rim > b.rim + .25, 'strokes that touch while wet each keep their own edge');
    const s = await L.sum(p); await wash(p, 'clean', blue, line(150, 60, 250, 60, .5, .5), { size: 30 }); await undo(p); await rest(p); ok(await L.sum(p) === s, 'undo gives back the same edges');
    const marks = p => p.evaluate(async () => { const w = artapp.engine.wet, t = await w.read(['0,0']), h = new Uint16Array(t[0]); return [30, 90].map(y => h[(y * 256 + 128 + 100) * 4 + 1]); });
    const was = await marks(p); await p.evaluate(() => artapp.saveNow()); ({ p } = await reopen()); await p.waitForFunction(() => !!artapp.doc); await p.evaluate(() => document.getElementById('dlg').close());
    ok(was[0] !== was[1] && JSON.stringify(await marks(p)) === JSON.stringify(was), 'saved wet paint remembers which edge each stroke had');
    ok(await p.evaluate(async () => { const w = artapp.engine.wet, [t] = await w.read(['0,0']), h = new Uint16Array(t); for (let i = 1; i < h.length; i += 4) if (i % 1024 > 512) h[i] = 0; w.write('0,0', new Uint8Array(h.buffer)); const n = new Uint16Array((await w.read(['0,0']))[0]); return n[(30 * 256 + 228) * 4 + 1] === 0x58b8; }), 'wet paint saved before this setting existed gets the middle setting');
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
  // Groups, masks, clipping and blend modes, against sums worked out here.
  async stack({ p }) {
    await small(p); const E = (f, a) => p.evaluate(f, a);
    await E(() => { const e = artapp.engine; e.setPaper({ ...e.paper, on: false, show: false, color: [1, 1, 1] }); window.img = (r, g, b, a, w = 480, h = 240) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) d.set([r, g, b, a], i); return { width: w, height: h, data: d }; };
      window.at = async (x = 100, y = 100, o = {}) => [...await e.pixels(1, 1, { origin: [x, y], ...o })]; e.putImage(e.layer, img(200, 100, 50, 255)); e.addImage('Top', img(100, 150, 220, 128), 0, 0); });
    const near = (a, b, t = 1.6) => a.slice(0, b.length).every((v, i) => Math.abs(v - b[i]) <= t);
    const b = [200, 100, 50].map(v => v / 255), s = [100, 150, 220].map(v => v / 255), al = 128 / 255, mix = f => b.map((v, i) => 255 * (v * (1 - al) + f(v, s[i]) * al));
    const want = { multiply: (b, s) => b * s, screen: (b, s) => b + s - b * s, overlay: (b, s) => b <= .5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s), 'color dodge': (b, s) => Math.min(1, b / (1 - s)), 'color burn': (b, s) => 1 - Math.min(1, (1 - b) / s), difference: (b, s) => Math.abs(b - s), 'linear light': (b, s) => Math.max(0, Math.min(1, b + 2 * s - 1)), divide: (b, s) => Math.min(1, b / s), darken: Math.min, subtract: (b, s) => Math.max(0, b - s) };
    for (const [m, f] of Object.entries(want)) { await E(m => artapp.engine.setBlend(artapp.engine.layer, m), m); const got = await E(() => at()); assert(near(got, mix(f)), `${m}: ${got} should be ${mix(f)}`); }
    ok(true, `${Object.keys(want).length} blend modes give the expected colour`);
    await E(() => { const e = artapp.engine; e.setBlend(e.layer, 'normal'); e.groupLayer(); e.setOpacity(e.layer, 1, .5); });
    ok(near(await E(() => at()), b.map((v, i) => 255 * (v * (1 - al / 2) + s[i] * al / 2))), 'fading a group fades what is inside');
    await E(() => { const e = artapp.engine; e.setOpacity(e.layer, .5, 1); e.active = 1; e.setBlend(e.layer, 'multiply'); e.active = 2; }); const through = await E(() => at());
    ok(near(through, mix((b, s) => b * s)), 'a pass-through group blends with what is below it');
    await E(() => artapp.engine.setBlend(artapp.engine.layer, 'normal')); ok(near(await E(() => at()), mix((b, s) => s)), 'a closed group blends only inside itself');
    // clipping: the clipped layer shows only where the one below has paint
    await E(() => { const e = artapp.engine; while (e.layers.length > 1) e.deleteLayer(); e.clearLayer(); e.putImage(e.layer, img(0, 0, 255, 255, 200, 240)); e.addImage('Clip', img(255, 0, 0, 255), 0, 0); e.setClip(e.layer, true); });
    ok(near(await E(() => at(100)), [255, 0, 0]) && near(await E(() => at(300)), [255, 255, 255]), 'clipping keeps a layer inside the one below');
    await E(() => { const e = artapp.engine; e.active = 0; e.compose(); e.setOpacity(e.layer, 1, .5); }); ok(near(await E(() => at(100)), [255, 128, 128]), 'and follows its opacity'); await E(() => { const e = artapp.engine; e.setOpacity(e.layer, .5, 1); });
    // masks: eraser hides, pencil brings back, all undoable
    const s0 = await L.sum(p); await E(() => { artapp.engine.active = 1; artapp.engine.compose(); artapp.engine.setClip(artapp.engine.layer, false); }); const s1 = await L.sum(p); await E(() => artapp.engine.addMask()); ok(await L.sum(p) === s1, 'a new mask hides nothing');
    await E(() => { artapp.setTool('eraser'); artapp.settings.eraser = 'hard'; }); await L.pen(p, line(20, 120, 460, 120, .9, .9)); ok(near(await E(() => at(300, 120)), [255, 255, 255]) && near(await E(() => at(100, 120)), [0, 0, 255]), 'the eraser on a mask hides the layer'); const s2 = await L.sum(p);
    ok((await E(async () => at(300, 120, { only: artapp.engine.layer, clear: true })))[3] === 255, 'without touching its paint');
    await E(() => { artapp.setTool('pencil'); Object.assign(artapp.find('8b'), { size: 40, grainOn: false }); artapp.settings.pencil = '8b'; }); for (let i = 0; i < 6; i++) await L.pen(p, line(280, 120, 460, 120, 1, 1)); ok((await E(() => at(350, 120)))[1] < 40, 'the pencil on a mask brings it back');
    for (let i = 0; i < 6; i++) await undo(p); ok(await L.sum(p) === s2, 'undo works on masks'); await undo(p); ok(await L.sum(p) === s1, 'back to the start'); await redo(p);
    await E(async () => { window.keep = await artapp.engine.pixels(480, 240, { n: 1 }); artapp.engine.applyMask(); }); ok(await diff(p) <= 1 && await E(() => !artapp.engine.layer.mask), 'applying a mask keeps the look'); await undo(p);
    // live strokes in a blended stack look the same before and after the pen lifts
    await E(() => { const e = artapp.engine; e.onMask = false; e.active = 0; e.compose(); }); await L.pen(p, line(20, 60, 460, 60, .8, .8), { keep: true });
    const jump = await E(async () => { const e = artapp.engine; artapp.input.frame(); const enc = e.dev.createCommandEncoder(); e.resolve(enc); e.dev.queue.submit([enc.finish()]); const a = await e.pixels(480, 240, { n: 1 }); artapp.input.finish(false); const b = await e.pixels(480, 240, { n: 1 }); let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; }); ok(jump <= 3, `a stroke under other layers does not change when the pen lifts (${jump})`);
    await E(() => { const e = artapp.engine; e.setProp(e.layer, 'lock', true); artapp.settings.color = [0, 1, 0]; }); await L.pen(p, line(20, 200, 460, 200, 1, 1)); ok((await E(() => at(300, 200, { only: artapp.engine.layer, clear: true })))[3] === 0 && (await E(() => at(100, 200, { only: artapp.engine.layer, clear: true })))[1] > 200, 'Paint Inside keeps to existing paint');
    // order and nesting
    const shape = () => E(() => artapp.engine.layers.map(l => l.name + (l.parent ? '<' + artapp.engine.byId(l.parent).name : '')).join(' '));
    await E(() => { const e = artapp.engine; while (e.canDelete()) e.deleteLayer(); e.layer.name = 'A'; e.addLayer('B'); e.addLayer('C'); e.groupLayer(); e.layer.name = 'G'; });
    ok(await shape() === 'A B C<G G', 'grouping'); await E(() => { const e = artapp.engine; e.active = 1; e.moveLayer(1); }); ok(await shape() === 'A B<G C<G G', 'moving up goes into an open group'); await E(() => { artapp.engine.moveLayer(1); artapp.engine.moveLayer(1); }); ok(await shape() === 'A C<G G B', 'and out of the top');
    await E(() => artapp.engine.moveLayer(-1)); ok(await shape() === 'A C<G B<G G', 'moving down goes back in'); await E(() => { const e = artapp.engine; e.active = 3; e.duplicateLayer(); }); ok(await shape() === 'A C<G B<G G C<G copy B<G copy G copy', 'copying a group copies its layers');
    await E(() => { const e = artapp.engine; e.relocate(e.byId(e.layers[3].id), e.layers[6], null); }); ok(await shape() === 'A C<G copy B<G copy C<G B<G G<G copy G copy', 'a group can go inside a group');
    await E(() => { const e = artapp.engine; e.relocate(e.layers[6], e.layers[5], null); }); ok(await shape() === 'A C<G copy B<G copy C<G B<G G<G copy G copy', 'but not inside itself');
    await E(() => artapp.engine.deleteLayer()); const n = await E(() => artapp.engine.layers.length); await undo(p); ok(n < 7 && await E(() => artapp.engine.layers.length) === 7, 'deleting a group takes its layers, and undo returns them');
  },
  async select({ p }) {
    await small(p); const E = (f, a) => p.evaluate(f, a), drag = (pts, o) => L.pen(p, pts.map(q => [...q, .5]), o);
    await E(() => { artapp.engine.setPaper({ ...artapp.engine.paper, on: false, show: false, color: [1, 1, 1] }); window.at = async (x, y, o = {}) => [...await artapp.engine.pixels(1, 1, { origin: [x, y], ...o })]; window.count = () => artapp.engine.sel ? artapp.engine.sel.data.reduce((a, v) => a + v / 255, 0) : 0; artapp.setTool('select'); artapp.settings.sel = 'box'; });
    const blank = await L.sum(p); await drag([[100, 60], [180, 100], [300, 180]]); ok(Math.abs(await E(() => count()) - 200 * 120) < 700, 'a box selects its area'); ok(await L.sum(p) === blank, 'and the outline is not part of the picture');
    await E(() => { artapp.edit.how = 'take'; }); await drag([[100, 60], [150, 100], [200, 180]]); ok(Math.abs(await E(() => count()) - 100 * 120) < 700, 'taking away works'); await E(() => { artapp.edit.how = 'new'; });
    // painting stays inside, in pencil and in watercolour
    await E(() => { artapp.setTool('pencil'); Object.assign(artapp.find('8b'), { size: 60, grainOn: false }); artapp.settings.pencil = '8b'; artapp.settings.color = [0, 0, 0]; }); await L.pen(p, line(20, 120, 460, 120, 1, 1)); ok((await E(() => at(250, 120)))[0] < 120 && (await E(() => at(120, 120)))[0] === 255 && (await E(() => at(400, 120)))[0] === 255, 'pencil stays inside the selection'); await undo(p);
    await wash(p, 'mop', [.1, .2, .7], line(230, 120, 280, 120, .9, .9), { size: 150, water: 1 }); await run(p, 3); await rest(p); const inside = await rgb(p, { x: 230, y: 100, w: 40, h: 30 }), outside = await E(async () => { const px = await artapp.engine.pixels(90, 240, { origin: [100, 0] }); return Math.min(...px); }); ok(inside[0] < 225 && outside === 255, `wet paint does not run out of the selection (${inside}, ${outside})`);
    while (await E(() => artapp.engine.undoStack.length)) await undo(p); ok(await L.sum(p) === blank && await E(() => !artapp.engine.sel), 'everything undoes, selections too');
    // fill
    await E(() => { artapp.setTool('fill'); artapp.settings.color = [1, 0, 0]; const d = new Uint8Array(480 * 240); for (let y = 50; y < 190; y++) for (let x = 90; x < 390; x++) if (x < 94 || x > 385 || y < 54 || y > 185) d[y * 480 + x] = 255; artapp.engine.fill(d, [0, 0, 0]); artapp.engine.addLayer('Colour'); }); await drag([[240, 120]]); await p.waitForFunction(() => artapp.engine.marked(artapp.engine.layer));
    ok((await E(() => at(240, 120))).slice(0, 3).join() === '255,0,0' && (await E(() => at(40, 120)))[1] === 255 && await E(() => artapp.engine.layers.length) === 2, 'fill stops at lines on other layers');
    // move, resize, turn
    await E(() => { artapp.settings.keepShape = true; return artapp.edit.begin(); }); const box = await E(() => artapp.edit.box); ok(box[0] >= 88 && box[0] <= 96 && box[2] >= 384 && box[2] <= 392, 'the box fits the paint'); const pre = await L.sum(p);
    await drag([[240, 120], [260, 130], [290, 140]]); await E(() => artapp.edit.finish(true)); ok((await E(() => at(430, 140)))[1] === 0 && (await E(() => at(100, 80, { only: artapp.engine.layer, clear: true })))[3] === 0, 'dragging moves the layer'); await undo(p); ok(await L.sum(p) === pre, 'and undoes exactly');
    await E(async () => { await artapp.edit.begin(); }); const c = await E(() => artapp.edit.box); await drag([[c[2], c[3]], [c[2] - 20, c[3] - 10], [(c[0] + c[2]) / 2, (c[1] + c[3]) / 2]]); await E(() => artapp.edit.finish(true)); const half = await E(async () => { const px = await artapp.engine.pixels(480, 240, { only: artapp.engine.layer, clear: true }); let n = 0; for (let i = 3; i < px.length; i += 4) n += px[i] / 255; return n; }); ok(Math.abs(half / (292 * 132) - .25) < .02, `halving the size quarters the area (${(half / (292 * 132)).toFixed(3)})`); await undo(p);
    await E(async () => { await artapp.edit.begin(); for (let i = 0; i < 4; i++) artapp.edit.spin({ a: 0, b: -1, c: 1, d: 0 }); artapp.edit.finish(true); }); ok(await L.sum(p) === pre, 'four quarter turns change nothing');
    await E(async () => { await artapp.edit.begin(); artapp.edit.spin({ a: 0, b: -1, c: 1, d: 0 }); artapp.edit.finish(false); }); ok(await L.sum(p) === pre, 'cancelling puts it back');
    await E(async () => { const e = artapp.engine; e.setSel(new Uint8Array(480 * 240).map((_, i) => i % 480 < 240 ? 255 : 0)); await artapp.edit.begin(); artapp.edit.set({ a: 1, b: 0, c: 0, d: 1, x: -60, y: 0 }); artapp.edit.finish(true); }); ok((await E(() => at(40, 120)))[1] === 0 && (await E(() => at(200, 120)))[1] === 255 && (await E(() => at(300, 120)))[1] === 0, 'only the selected part moves'); await undo(p); ok(await L.sum(p) === pre, 'and undoes');
    await E(() => { artapp.engine.setSel(new Uint8Array(480 * 240).map((_, i) => i % 480 < 240 ? 255 : 0)); artapp.engine.copySelected(); }); ok(await E(() => artapp.engine.layers.length === 3 && !artapp.engine.sel) && (await E(() => at(150, 120, { only: artapp.engine.layer, clear: true }))).join() === '255,0,0,255' && (await E(() => at(300, 120, { only: artapp.engine.layer, clear: true })))[3] === 0, 'the selected part can go to a new layer'); await undo(p);
    await E(() => { artapp.engine.setSel(new Uint8Array(480 * 240).map((_, i) => i % 480 < 240 ? 255 : 0)); artapp.engine.addMask(); }); ok((await E(() => at(200, 120)))[1] === 0 && (await E(() => at(300, 120)))[1] === 255, 'a selection can become a mask');
    const s = await L.sum(p); await E(() => artapp.saveNow()); await E(async () => { const id = artapp.doc.id; await artapp.closeDoc(); await artapp.openDoc(id); }); ok(await L.sum(p) === s, 'masks are saved with the drawing');
  },
  async files({ p }) {
    await small(p); const E = (f, a) => p.evaluate(f, a), all = () => E(async () => { window.keep = await artapp.engine.pixels(480, 240, { n: 1 }); });
    await wash(p, 'round', [.16, .3, .62], line(60, 80, 400, 90, .5, .8), { size: 90 }); await run(p, 1); await rest(p); await E(() => { const e = artapp.engine; e.addLayer('Línea ✎'); artapp.setTool('pencil'); artapp.settings.color = [.5, .1, .1]; artapp.settings.pencil = '8b'; });
    await L.pen(p, line(60, 200, 400, 40, .9, .9)); await E(() => { const e = artapp.engine; e.setBlend(e.layer, 'hard light'); e.addMask(); artapp.setTool('eraser'); }); await L.pen(p, line(200, 20, 240, 220, .9, .9));
    await E(() => { const e = artapp.engine; e.onMask = false; e.groupLayer(); e.setOpacity(e.layer, 1, .7); e.active = 1; e.addLayer('Clip'); artapp.setTool('pencil'); }); await L.pen(p, line(60, 60, 400, 200, .9, .9)); await E(() => { const e = artapp.engine; e.setClip(e.layer, true); e.setOpacity(e.layer, 1, .8); e.active = 0; e.compose(); });
    await all(); const plan = () => E(() => JSON.stringify(artapp.engine.layers.map(l => [l.name, l.blend, +l.opacity.toFixed(2), l.visible, l.clip, !!l.mask, l.group, !!l.parent]))), was = await plan();
    const out = async ext => { const b64 = await E(async ext => { const u = new Uint8Array(await (await artapp.render(ext)).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); }, ext); const f = path.join(process.env.SHOTS || dir, 'out.' + ext); fs.writeFileSync(f, Buffer.from(b64, 'base64')); return f; };
    const back = async (f, type) => { await E(() => artapp.closeDoc()); await E(async ([b, name]) => artapp.openFile(new File([Uint8Array.from(atob(b), c => c.charCodeAt(0))], name)), [fs.readFileSync(f).toString('base64'), path.basename(f)]); await p.waitForFunction(() => !!artapp.doc).catch(async e => { throw new Error('not opened: ' + await p.textContent('#toast') + await p.textContent('#dlg')); }); };
    const psd = await out('psd'), tif = await out('tiff'), png = await out('png'), jpg = await out('jpeg');
    await back(psd); const d = await diff(p); console.log('  largest change after PSD out and back', d, await plan()); ok(d <= 4 && await plan() === was, 'a PSD comes back with the same look, layers, group, mask, clipping and blending');
    ok(await E(() => artapp.engine.paper.type === 'fine' && artapp.engine.layers.length === 4), 'and its paper as paper');
    await back(tif); await E(() => { artapp.engine.setPaper({ ...artapp.engine.paper, show: false }); }); const t = await diff(p); ok(t <= 1, `a TIFF holds exactly what was on screen (${t})`);
    await back(png); await E(() => { artapp.engine.setPaper({ ...artapp.engine.paper, show: false }); }); ok(await diff(p) <= 1, 'so does a PNG'); ok(fs.readFileSync(png).includes('sRGB') && fs.readFileSync(jpg).includes('ICC_PROFILE') && fs.readFileSync(tif).includes('acsp') && fs.readFileSync(psd).includes('acsp'), 'every file says its colours are sRGB');
    await E(() => artapp.closeDoc()); for (const f of [psd, tif]) { const cut = path.join(dir, 'cut' + path.extname(f)); fs.writeFileSync(cut, fs.readFileSync(f).subarray(0, 900)); await E(async ([b, n]) => artapp.openFile(new File([Uint8Array.from(atob(b), c => c.charCodeAt(0))], n)), [fs.readFileSync(cut).toString('base64'), path.basename(cut)]); ok(await E(() => !artapp.doc) && await p.isVisible('#toast'), `a damaged ${path.extname(f)} is refused with a message`); }
    p.errors.length = 0;
  },
  // Cloud folders, against stand-ins for the real services. Two browsers play the iPad and the PC.
  async cloud(o) { await cloudTest(o, 'google'); }, async onedrive(o) { await cloudTest(o, 'onedrive'); },
  async pcfolder({ p, ctx, reopen }) {
    await small(p); const E = (f, a) => p.evaluate(f, a); await L.pen(p, line(60, 60, 400, 180, .8, .8)); await E(() => artapp.engine.addLayer('Two')); await E(() => artapp.saveNow());
    await E(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('OneDrive', { create: true }); artapp.cloud.folderPicker = true; });
    const names = () => E(async () => { const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('OneDrive'), out = []; for await (const [n, h] of top.entries()) if (h.kind === 'file') out.push(n); else for await (const [m] of h.entries()) out.push(n + '/' + m); return out.sort(); });
    await p.click('#cloud'); await p.click('text=Folder on this computer'); await p.waitForFunction(() => artapp.cloud.on && artapp.cloud.status === 'idle' && artapp.cloud.upToDate(artapp.doc)); await until(p, async () => !(await artapp.store.extra.keys('out/')).length && !artapp.cloud.jobs.some(j => ['waiting', 'making', 'sending'].includes(j.state)));
    let n = await names(); console.log('  ', n.join(' | ')); ok(n.length === 2 && n.some(x => x.endsWith('.psd')) && n.some(x => /working files\/.*~\w+\.artapp$/.test(x)), 'a folder on the PC gets the working file and a PSD');
    await E(async () => { const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('OneDrive'); for await (const [n, h] of top.entries()) if (n.endsWith('.psd')) { const w = await h.createWritable(); await w.write('edited elsewhere'); await w.close(); } document.getElementById('dlg').close(); });
    await L.pen(p, line(60, 180, 400, 60, .8, .8)); await E(() => artapp.cloudNow()); n = await names(); ok(n.filter(x => x.endsWith('.psd')).length === 2, 'a PSD changed by other software is not written over');
    await E(async () => { artapp.doc.name = 'Renamed'; artapp.doc.modified = Date.now(); await artapp.cloudNow(); }); n = await names(); ok(n.filter(x => x.endsWith('.artapp')).length === 1 && n.some(x => x.includes('/Renamed ~')), 'renaming a drawing renames its file');
  },
  async tip({ p }) { // marks under the tip, however the pen leans and whatever the page has done
    await fresh(p); const E = (f, a) => p.evaluate(f, a);
    const mid = () => E(async () => { const px = await artapp.engine.pixels(1000, 800, { clear: true, n: 1 }); let t = 0, y = 0, x = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) { const k = i >> 2; t += px[i]; y += px[i] * Math.floor(k / 1000); x += px[i] * (k % 1000); } return [x / t, y / t]; });
    for (const [id, size] of [['hb', 3.4], ['8b', 30], ['cpencil', 20]]) for (const alt of [1.05, .55, .4]) {
      await E(() => artapp.engine.clearLayer()); await E(([id, size]) => { artapp.useBrush(artapp.find(id)); artapp.app.brush().size = size; }, [id, size]);
      await L.pen(p, line(300, 400, 700, 400, .5, .5, alt)); const m = await mid(); ok(Math.abs(m[1] - 400) < 1.5 && Math.abs(m[0] - 500) < 25, `${id} at ${Math.round(alt * 57.3)}° marks under the tip (${Math.abs(m[1] - 400).toFixed(1)} px to the side)`);
    }
    await p.click('#more'); await p.click('text=Check the Pencil position'); await E(() => { artapp.settings.penKnown = false; }); const cb = await p.locator('#aim i').boundingBox(); for (let i = 0; i < 3; i++) await p.mouse.click(cb.x + 30.5, cb.y + 10.5); const said = await p.textContent('#aim p'); console.log('   ' + said); ok(/20 above/.test(said), 'the position check measures how far off a touch is'); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/aim.png' }); await p.click('#aim >> text=Close');
    for (const [name, css] of [['short', 'height:calc(100% - 64px)'], ['moved', 'top:40px;height:calc(100% - 40px)'], ['narrow', 'width:calc(100% - 90px)']]) { // the page changes without any resize event reaching the app
      await E(() => artapp.engine.clearLayer()); await E(css => { document.getElementById('c').style.cssText = css; }, css);
      const at = await E(() => { const c = document.getElementById('c'), ev = (n, x, y, t) => { const e = new PointerEvent(n, { pointerId: 5, pointerType: 'pen', clientX: x, clientY: y, pressure: .5, button: n === 'pointermove' ? -1 : 0, buttons: 1, bubbles: true, altitudeAngle: 1.05, azimuthAngle: .7 }); Object.defineProperty(e, 'timeStamp', { value: 1000 + t }); c.dispatchEvent(e); }; ev('pointerdown', 500, 700, 0); for (let i = 1; i <= 40; i++) ev('pointermove', 500 + i * 5, 700, i * 4); ev('pointerup', 700, 700, 170); const r = c.getBoundingClientRect(), v = artapp.view; return { r: [r.left, r.top, r.width, r.height], cv: [c.width, c.height], v: [v.s, v.x, v.y] }; });
      const m = await mid(), sx = at.r[0] + (m[0] * at.v[0] + at.v[1]) * at.r[2] / at.cv[0], sy = at.r[1] + (m[1] * at.v[0] + at.v[2]) * at.r[3] / at.cv[1];
      ok(Math.abs(sy - 700) < 1.5 && Math.abs(sx - 600) < 6, `a ${name} page still marks under the tip (${Math.abs(sy - 700).toFixed(1)} px to the side)`);
    }
  },
  async hold({ p }) { // the round erase button, with a finger on it and a pen drawing
    await fresh(p); const E = (f, a) => p.evaluate(f, a), row = { x: 400, y: 390, w: 200, h: 20 };
    const f = n => E(n => { const h = document.getElementById('hold'), r = h.getBoundingClientRect(); h.dispatchEvent(new PointerEvent(n, { pointerId: 77, pointerType: 'touch', clientX: r.x + 30, clientY: r.y + 30, button: 0, buttons: 1, bubbles: true, cancelable: true })); }, n);
    const draw = async () => { await E(() => { artapp.setTool('pencil'); artapp.app.brush().size = 40; }); for (let i = 0; i < 2; i++) await L.pen(p, line(300, 400, 700, 400, .7, .7)); return ink(p, row); }, rub = () => L.pen(p, line(300, 400, 700, 400, .35, .35)), kind = () => E(() => artapp.app.brush().kind);
    let a = await draw(); await f('pointerdown'); await rub(); let b = await ink(p, row); console.log('   ink', a.toFixed(3), 'after one light rub', b.toFixed(3)); ok(b < a * .5, 'holding the button and drawing erases'); await p.waitForTimeout(400); await f('pointerup'); ok(await kind() === 'pencil', 'letting go goes back to the pencil');
    a = await draw(); await f('pointerdown'); await f('pointercancel'); await rub(); b = await ink(p, row); ok(b < a * .5 && await kind() === 'eraser', 'it still erases when iPadOS takes the finger for a resting hand'); ok(/tap to stop/.test(await p.textContent('#hold')), 'and the button says how to stop');
    await f('pointerdown'); await f('pointerup'); ok(await kind() === 'pencil', 'a tap stops it');
    await f('pointerdown'); await f('pointerup'); ok(await kind() === 'eraser', 'a tap keeps erasing'); await E(() => artapp.setTool('pencil')); ok(await kind() === 'pencil', 'choosing a tool stops erasing');
    a = await draw(); await E(() => artapp.setTool('select')); await f('pointerdown'); await rub(); ok(await ink(p, row) < a * .5, 'it erases from the Select tool too'); await p.waitForTimeout(400); await f('pointerup');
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
    for (const [t, sig] of [['PNG', '89504e47'], ['JPEG', 'ffd8ff'], ['PSD', '38425053'], ['TIFF', '49492a00'], ['ArtApp', '41525441']]) { await p.click(`#dlg .seg >> text="${t}"`); await p.waitForFunction(() => document.querySelector('#dlg .main').disabled); await p.waitForSelector('#dlg button.main:not([disabled])'); const [d] = await Promise.all([p.waitForEvent('download'), p.click('#dlg .main')]); const f = await d.path(); ok(fs.readFileSync(f).toString('hex').startsWith(sig), `${t} saves as ${d.suggestedFilename()} (${Math.round(fs.statSync(f).size / 1024)} KB)`); await p.click('#share'); await p.waitForSelector('#dlg button.main:not([disabled])'); }
    await p.keyboard.press('Escape'); await p.click('#home'); await p.waitForSelector('.card img[src]'); await shot('gallery');
    await p.click('[aria-label^="More for"]'); await p.click('text=Make a copy'); await p.waitForFunction(() => document.querySelectorAll('.card').length === 2);
    await p.click('[aria-label^="More for"]'); await p.click('#dlg >> text=Delete'); await p.waitForFunction(() => document.querySelectorAll('.card').length === 1);
    await p.click('text=Recently deleted'); await p.click('text=Put back'); await p.waitForFunction(() => document.querySelectorAll('.card').length === 2); ok(true, 'copy, delete and put back');
  },
  // The PC layout: shortcuts, mouse, and pens without tilt or with an eraser end.
  async desk({ p }) {
    const { E, key, at, drag, tool } = hands(p), cols = depth(p);
    await fresh(p); const blank = await L.sum(p);
    ok(await p.isVisible('#dockColor') && await p.isVisible('#dockLayers') && await p.isHidden('#hold'), 'colours and layers are open beside the drawing');
    await drag([200, 200], [600, 240]); const one = await L.sum(p); ok(one !== blank && await p.isVisible('#dockLayers'), 'the mouse draws, and the panels stay');
    ok(await ink(p, { x: 380, y: 210, w: 40, h: 30 }) > .005, 'the line lands under the pointer');
    // straight lines
    await key('Control+z'); ok(await L.sum(p) === blank, 'Ctrl+Z undoes'); await key('Control+y'); ok(await L.sum(p) === one, 'Ctrl+Y redoes'); await key('Control+z');
    await p.keyboard.down('Shift'); await drag([200, 500], [700, 506]); await p.keyboard.up('Shift'); const mid = await cols(450); ok(mid[0] > 490 && mid[1] < 510, `Shift draws a straight line, levelled when nearly level (${mid})`);
    await p.keyboard.down('Shift'); await p.mouse.click(...await at(700, 300)); await p.keyboard.up('Shift'); ok(await ink(p, { x: 692, y: 390, w: 16, h: 16 }) > .05, 'Shift+click carries on from the last line');
    await key('Control+z'); await key('Control+z'); ok(await L.sum(p) === blank, 'each line is one undo step');
    await p.mouse.move(...await at(200, 300)); await p.mouse.down(); await p.mouse.move(...await at(500, 300)); await key('Escape'); await p.mouse.up(); ok(await L.sum(p) === blank, 'Escape drops the stroke being drawn');
    // speed
    const wide = async gap => { await L.pen(p, Array.from({ length: 61 }, (_, i) => [200 + i * gap, 400, .5, Math.PI / 2]), { type: 'mouse' }); const v = await ink(p, { x: 200 + Math.round(gap * 40), y: 380, w: 20, h: 40 }); await undo(p); return v; };
    const slow = await wide(1.2), quick = await wide(8); console.log('  slow and quick mouse line', slow, quick); ok(slow > quick * 1.2, 'a quick mouse line is lighter than a slow one');
    // view
    const v = () => E(() => ({ s: artapp.view.s, r: artapp.view.r, x: artapp.view.x, y: artapp.view.y })); let a = await v(); const c = await at(500, 400); await p.mouse.move(...c); await p.mouse.wheel(0, -200); await p.waitForTimeout(80); let b = await v(); ok(b.s > a.s * 1.2 && Math.hypot(...(await at(500, 400)).map((n, i) => n - c[i])) < 1.5, 'scrolling zooms at the pointer');
    await p.keyboard.down('Space'); await drag([500, 400], [600, 400]); await p.keyboard.up('Space'); a = await v(); ok(a.x - b.x > 50 && await L.sum(p) === blank, 'Space and drag moves the paper'); await drag([500, 400], [450, 400], { button: 'middle' }); ok((await v()).x < a.x - 20, 'so does the middle button');
    await p.keyboard.down('r'); await p.mouse.move(1000, 512); await p.mouse.down(); await p.mouse.move(900, 800, { steps: 5 }); await p.mouse.up(); await p.keyboard.up('r'); ok(Math.abs((await v()).r) > .3 && await p.isVisible('#turned'), 'R and drag turns it'); await p.click('#turned'); ok((await v()).r === 0, 'the angle button sets it upright'); await key('Control+0');
    const box = await E(() => { const d = artapp.app.dpr, a = artapp.view.toScreen(0, 0).map(v => v / d), b = artapp.view.toScreen(1000, 800).map(v => v / d), k = document.getElementById('dock').getBoundingClientRect(), t = document.getElementById('tools').getBoundingClientRect(); return a[0] >= t.right && b[0] <= k.left && b[1] <= innerHeight; }); ok(box, 'fit keeps the page clear of the tools and panels');
    await p.setViewportSize({ width: 1100, height: 700 }); await p.waitForTimeout(200); ok(await E(() => artapp.view.toScreen(1000, 0)[0] / artapp.app.dpr <= document.getElementById('dock').getBoundingClientRect().left), 'a fitted page follows the window size');
    await p.setViewportSize({ width: 800, height: 700 }); await p.waitForSelector('#dock', { state: 'hidden' }); ok(true, 'a narrow window tucks the panels away'); await p.click('#layers'); ok(await p.isVisible('#panel #rows'), 'and they still open from their buttons'); await key('Escape'); ok(await p.isHidden('#panel'), 'Escape closes a panel'); await p.setViewportSize({ width: 1366, height: 1024 }); await p.waitForTimeout(200);
    // keys
    await key('w'); assert.equal(await tool(), 'water'); await key('g'); assert.equal(await tool(), 'fill'); await key('l'); assert.equal(await tool(), 'select'); await key('e'); assert.equal(await tool(), 'eraser'); await key('b'); assert.equal(await tool(), 'pencil'); ok(true, 'letters choose tools');
    await p.click('#eraser'); await key('b'); await key('Space'); ok(await tool() === 'pencil', 'Space does not press the button clicked last');
    await p.keyboard.down('e'); await drag([200, 200], [300, 200]); await p.keyboard.up('e'); ok(await tool() === 'pencil', 'holding E erases, then goes back');
    const br = () => E(() => { const b = artapp.app.brush(); return { id: b.id, size: b.size, op: b.opacity }; }), b0 = await br(); await key(']'); ok((await br()).size > b0.size, '] makes the brush bigger'); await key('['); await key('4'); ok((await br()).op === .4, 'numbers set the strength'); await key('0'); await key('.'); ok((await br()).id !== b0.id, 'the full stop key goes to the next pencil'); await key(',');
    const n0 = await E(() => artapp.engine.layers.length); await key('Shift+N'); ok(await E(() => artapp.engine.layers.length) === n0 + 1, 'Shift+N adds a layer'); await key('PageDown'); ok(await E(() => artapp.engine.active) === 0, 'Page Down goes to the layer below'); await key('PageUp');
    await key('?'); ok(await p.isVisible('.keys'), '? lists the shortcuts'); await key('Escape');
    // right-click
    const q = await at(400, 300), s0 = await L.sum(p); await p.mouse.click(...q, { button: 'right' }); ok(await p.isVisible('#quick'), 'right-click opens brushes and colours'); await p.click('#quick >> text="4B"'); ok((await br()).id === '4b', 'and picks a brush'); await p.mouse.click(...await at(100, 700)); ok(await p.isHidden('#quick') && await L.sum(p) === s0, 'a click outside closes it without a mark');
    const z = (await br()).size; await p.mouse.move(...q); await p.mouse.down({ button: 'right' }); await p.mouse.move(q[0] + 100, q[1], { steps: 5 }); await p.mouse.up({ button: 'right' }); ok((await br()).size > z * 1.5 && await p.isHidden('#quick'), 'right-drag sizes the brush');
  },
  async desktools({ p }) {
    const { E, key, at, drag, tool } = hands(p); await fresh(p); const cols = depth(p);
    // selecting
    await key('l'); await E(() => { artapp.settings.sel = 'box'; }); await drag([100, 100], [200, 200]); await p.keyboard.down('Shift'); await drag([300, 100], [400, 200]); await p.keyboard.up('Shift'); const area = () => E(() => artapp.engine.sel ? artapp.engine.sel.data.reduce((n, v) => n + (v > 127), 0) : 0), two = await area(); ok(Math.abs(two - 20000) < 900, `Shift adds to a selection (${two})`);
    await p.keyboard.down('Alt'); await drag([300, 90], [410, 210]); await p.keyboard.up('Alt'); const left = await area(); ok(Math.abs(left - 10000) < 500, 'Alt takes away'); await key('Control+d'); ok(!await area(), 'Ctrl+D deselects'); await key('b');
    // moving, clipboard
    await E(() => { artapp.settings.mouseVaries = false; }); await L.pen(p, line(300, 300, 500, 300, .8, .8)); const before = await L.sum(p); await key('v'); await p.waitForFunction(() => artapp.edit.moving); await key('Shift+ArrowDown'); await key('Enter'); ok(await L.sum(p) !== before && await ink(p, { x: 340, y: 305, w: 100, h: 10 }) > .05, 'V and the arrow keys move a layer'); await key('Control+z'); ok(await L.sum(p) === before, 'and that undoes');
    await p.context().grantPermissions(['clipboard-read', 'clipboard-write']); await key('Control+c'); await p.waitForSelector('text="Copied"'); const L0 = await E(() => artapp.engine.layers.length); await key('Control+v'); await p.waitForFunction(() => artapp.edit.moving); await key('Enter'); ok(await E(() => artapp.engine.layers.length) === L0 + 1 && await ink(p, { x: 300, y: 380, w: 400, h: 40 }) > .02, 'copy and paste makes a new layer');
    // pens
    await E(() => { artapp.engine.clearLayer(); artapp.settings.pencil = '4b'; artapp.find('4b').size = 8; }); await key('b'); const wet = async (alt, side) => { await E(s => { artapp.settings.side = s; artapp.input.tilts = false; }, side); await L.pen(p, line(200, 600, 600, 600, .6, .6, alt)); const w = await cols(400, 4, 480); await undo(p); return w[1] - w[0]; };
    const thin = await wet(Math.PI / 2, false), leant = await wet(Math.PI / 2, true), real = await wet(.4, false), mixed = await wet(1.3, true); console.log('  widths: upright, S, really leaning, tilt pen with S', thin, leant, real, mixed); ok(leant > thin * 2 && real > thin * 2 && mixed < leant, 'a leaning pen shades, S shades for a pen without tilt, and real tilt wins'); await E(() => { artapp.settings.side = false; });
    const soft = await (async () => { await L.pen(p, line(200, 600, 600, 600, .1, .1)); const v = await ink(p, { x: 380, y: 580, w: 40, h: 40 }); await undo(p); return v; })(), hard = await (async () => { await L.pen(p, line(200, 600, 600, 600, .9, .9)); return ink(p, { x: 380, y: 580, w: 40, h: 40 }); })(); ok(hard > soft * 2, 'pen pressure changes the line');
    await E(() => { artapp.settings.eraser = 'hard'; }); await E(async () => { const { app } = artapp, c = document.getElementById('c'); const ev = (n, x, i) => { const [a, b] = app.view.toScreen(x, 600); c.dispatchEvent(new PointerEvent(n, { pointerId: 8, pointerType: 'pen', clientX: a / app.dpr, clientY: b / app.dpr, pressure: .9, button: n === 'pointermove' ? -1 : 5, buttons: n === 'pointerup' ? 0 : 32, bubbles: true, tiltX: 20, tiltY: 10 })); }; for (let k = 0; k < 4; k++) { ev('pointerdown', 340, 0); for (let i = 1; i < 30; i++) ev('pointermove', 340 + i * 4, i); ev('pointerup', 460, 30); } });
    ok(await ink(p, { x: 380, y: 590, w: 40, h: 20 }) < .02 && await tool() === 'pencil' && await E(() => artapp.app.brush().kind) === 'pencil', 'the eraser end erases, then the pencil is back');
    await p.click('#more'); await p.click('text=Check my pen or tablet'); const pad = await p.locator('.pencheck').boundingBox(); await p.mouse.move(pad.x + 50, pad.y + 50); await p.mouse.down(); await p.mouse.move(pad.x + 200, pad.y + 80); await p.mouse.up(); ok(await p.isVisible('text=came through as a mouse'), 'the pen check explains a pen that arrives as a mouse'); await key('Escape'); await key('Escape');
    // layout choice, and what is kept
    await p.click('#layers'); ok(await p.isHidden('#dockLayers') && await p.isVisible('#dockColor'), 'the Layers button puts its panel away'); await p.click('#layers'); const end = await L.sum(p); await p.waitForTimeout(500); await p.reload(); await p.waitForFunction(() => !!artapp.doc); ok(await L.sum(p) === end && await p.isVisible('#dockLayers'), 'the drawing and the panels come back');
    await E(() => { artapp.settings.layout = 'touch'; artapp.layout(); }); ok(await p.isHidden('#dock') && await p.isVisible('#hold'), 'the touch layout can be chosen');
  },
  async guides({ p, ctx, url, reopen }) {
    await fresh(p); const E = (f, a) => p.evaluate(f, a), cols = depth(p), G = f => E(`(() => { const g = artapp.guides.g; (${f})(g); artapp.guides.changed(); })()`);
    await E(() => { artapp.settings.snapShape = false; }); const blank = await L.sum(p);
    await L.pen(p, line(100, 200, 700, 240, .7, .7, 1.05, 60, 12)); const plain = await ink(p, { x: 100, y: 150, w: 600, h: 150 }); await undo(p); ok(plain > .005 && await L.sum(p) === blank, 'with no guides, strokes are free');
    ok(await E(() => document.getElementById('guides').style.display) === 'none', 'and nothing extra is on the screen');
    // ruler
    await p.click('#guide'); await p.click('#panel >> text="Ruler"'); ok(await p.isVisible('#guides .body') && await E(() => document.getElementById('guide').classList.contains('lit')), 'the panel puts a ruler on the page');
    await p.screenshot({ path: (process.env.SHOTS || dir) + '/ruler.png' }); await p.click('#guide'); await G(g => { g.aid.x = 500; g.aid.y = 400; g.aid.r = 0; });
    await L.pen(p, line(700, 396, 900, 396, .7, .7, 1.05, 60, 30)); const a = await cols(720), b = await cols(870); ok(a && b && Math.abs(a[0] - b[0]) <= 1 && Math.abs((a[0] + a[1]) / 2 - 400) < 2.5, `a wobbly stroke by the edge runs straight (${a}, ${b})`); await undo(p);
    await L.pen(p, line(700, 100, 900, 160, .7, .7)); ok(await ink(p, { x: 700, y: 90, w: 200, h: 80 }) > .005, 'a stroke away from the edge is free'); await undo(p);
    // dragging and turning it
    const tap = async (from, to, type = 'pen', o = {}) => E(({ from, to, type, o }) => { const c = document.getElementById('c'), ev = (n, x, y) => c.dispatchEvent(new PointerEvent(n, { pointerId: o.id || 31, pointerType: type, clientX: x, clientY: y, pressure: .5, width: 20, height: 20, button: n === 'pointermove' ? -1 : 0, buttons: n === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true })); ev('pointerdown', ...from); for (let i = 1; i <= 10; i++) ev('pointermove', from[0] + (to[0] - from[0]) * i / 10, from[1] + (to[1] - from[1]) * i / 10); if (!o.keep) ev('pointerup', ...to); }, { from, to, type, o });
    const grip = id => E(id => { const g = artapp.guides.grips().find(g => g.id === id); return [g.x, g.y]; }, id), mid = await E(() => { const [x, y] = artapp.guides.scr(artapp.guides.g.aid.x, artapp.guides.g.aid.y); return [x + 60, y + 40]; }), clean = await L.sum(p);
    await E(() => { artapp.settings.finger = false; }); await tap(mid, [mid[0], mid[1] + 50], 'touch'); const y1 = await E(() => artapp.guides.g.aid.y); ok(y1 > 420 && await L.sum(p) === clean, 'a finger drags the ruler, even with finger drawing off, and leaves no mark');
    const t = await grip('turnR'); await tap(t, [t[0] - 30, t[1] - 150]); const r = await E(() => artapp.guides.g.aid.r); ok(r < -.2, `the end turns it (${Math.round(r * 57.3)}°)`);
    const r2 = await E(async () => { artapp.input.penAt = -1e9; const { guides: G } = artapp, c = document.getElementById('c'), [x, y] = G.scr(G.g.aid.x, G.g.aid.y), r = G.g.aid.r, q = [x + Math.cos(r) * 40 - Math.sin(r) * 35, y + Math.sin(r) * 40 + Math.cos(r) * 35], ev = (n, id, a, b) => c.dispatchEvent(new PointerEvent(n, { pointerId: id, pointerType: 'touch', clientX: a, clientY: b, width: 20, height: 20, button: 0, buttons: 1, bubbles: true, cancelable: true })), v = artapp.view.s; ev('pointerdown', 41, ...q); ev('pointerdown', 42, q[0] + 100, q[1]); ev('pointermove', 42, q[0], q[1] + 100); ev('pointerup', 42, q[0], q[1] + 100); ev('pointerup', 41, ...q); return [G.g.aid.r - r, artapp.view.s === v]; }); ok(Math.abs(r2[0] - Math.PI / 2) < .1 && r2[1], 'two fingers turn it without zooming the page');
    const was = await E(() => JSON.stringify(artapp.guides.g.aid)), m2 = await E(() => { const { guides: G } = artapp, a = G.g.aid, [x, y] = G.scr(a.x, a.y); return [x - Math.sin(a.r) * 35, y + Math.cos(a.r) * 35]; }); await tap(m2, [m2[0] + 30, m2[1]], 'touch', { keep: true }); await L.pen(p, line(60, 60, 200, 60, .7, .7)); ok(await E(() => JSON.stringify(artapp.guides.g.aid)) === was, 'a hand resting on it is ignored once the pencil lands'); await undo(p);
    // shapes
    await E(() => { artapp.settings.finger = true; }); await G(g => Object.assign(g.aid, { kind: 'circle', x: 500, y: 400, w: 200, h: 200, r: 0 }));
    const ring = Array.from({ length: 40 }, (_, i) => { const t = i / 39 * 6.4, k = 200 + Math.sin(i) * 14; return [500 + k * Math.cos(t), 400 + k * Math.sin(t), .7]; }); await L.pen(p, ring);
    const off = await E(async () => { const px = await artapp.engine.pixels(1000, 800, { clear: true, n: 1 }); let worst = 0, n = 0; for (let y = 0; y < 800; y++) for (let x = 0; x < 1000; x++) if (px[(y * 1000 + x) * 4 + 3] > 40) { n++; worst = Math.max(worst, Math.abs(Math.hypot(x + .5 - 500, y + .5 - 400) - 200)); } return { worst, n }; }); ok(off.worst < 5 && off.n > 2000, `a rough loop follows the circle (within ${off.worst.toFixed(1)} px)`); await undo(p);
    await G(g => { g.aid.kind = 'square'; }); await L.pen(p, [[320, 205, .8], [500, 190, .8], [690, 208, .8], [712, 230, .8], [705, 400, .8], [694, 590, .8]]); const corner = await ink(p, { x: 696, y: 196, w: 8, h: 8 }), cut = await ink(p, { x: 660, y: 215, w: 25, h: 25 }); ok(corner > .1 && cut < .01, 'corners stay sharp'); await undo(p);
    // fill inside, stretch, water
    await E(() => { artapp.setTool('fill'); artapp.settings.color = [.8, .1, .1]; }); await L.pen(p, [[500, 400, .5]]); await p.waitForFunction(() => artapp.engine.undoStack.length > 0); ok(await ink(p, { x: 320, y: 220, w: 360, h: 360 }) > .99 && await ink(p, { x: 100, y: 100, w: 80, h: 600 }) < .001, 'Fill inside a shape guide fills the shape'); await undo(p);
    await E(() => artapp.setTool('pencil')); const wd = await grip('wide'); await tap(wd, [wd[0] + 60, wd[1]]); ok(await E(() => artapp.guides.g.aid.w > 230 && artapp.guides.g.aid.h === 200), 'the side handle stretches it');
    await G(g => { g.aid.w = 200; }); await wash(p, 'round', [.1, .2, .7], [[320, 196, .7], [450, 212, .7], [600, 190, .7]], { size: 30 }); await rest(p); ok(await ink(p, { x: 400, y: 192, w: 100, h: 16 }) > .2 && await ink(p, { x: 400, y: 240, w: 100, h: 20 }) < .02, 'watercolour follows a guide too'); await E(() => artapp.engine.dry()); const dried = await L.sum(p);
    // keeping
    await G(g => { g.sym.kind = 'round'; g.sym.n = 5; g.grid.kind = '2'; }); const set = await E(() => JSON.stringify(artapp.guides.g)); await p.waitForTimeout(900); ({ p } = await reopen()); await p.waitForFunction(() => !!artapp.doc && artapp.app.ready()); const got = await p.evaluate(() => JSON.stringify(artapp.guides.g)), now = await L.sum(p); if (got !== set || now !== dried) console.log(got, set, now, dried); ok(got === set && now === dried, 'guides and picture come back after a force-close');
    ok(await p.evaluate(async () => { const b = await artapp.store.backup(artapp.doc.id), d = await artapp.store.restore(b); return JSON.stringify(d.guides) === JSON.stringify(artapp.guides.g); }), 'and travel in the ArtApp file');
    await p.keyboard.press('h'); ok(await p.evaluate(() => !artapp.guides.lit && artapp.guides.g.sym.kind === 'round'), 'H switches them all off without losing them');
    ok(await p.evaluate(async () => { const id = artapp.doc.id; await artapp.closeDoc(); const d = await artapp.store.get(id); delete d.guides; const m = d.modified; await artapp.store.save(d); await artapp.openDoc(id); await artapp.saveNow(); return artapp.guides.g.aid.kind === 'none' && !artapp.guides.any && artapp.doc.modified === m; }) && await L.sum(p) === dried, 'a drawing from before guides opens as it was, and is not marked as changed');
    ok(await p.evaluate(() => { artapp.guides.load({ aid: { kind: 'x', w: null }, grid: { v: 7 }, sym: { n: 1e9 } }, 1000, 800); return artapp.guides.g.aid.kind === 'none' && artapp.guides.g.sym.n === 12; }), 'damaged guide settings do no harm');
  },
  async symmetry({ p }) {
    await fresh(p); const E = (f, a) => p.evaluate(f, a), set = o => E(o => { Object.assign(artapp.guides.g.sym, { x: 500, y: 400, r: 0, n: 6, mirror: true }, o); artapp.guides.changed(); }, o); await E(() => { artapp.settings.snapShape = false; Object.assign(artapp.app.brush(), { size: 8 }); });
    const alike = (f, w = 1000, h = 800) => E(async ([f, w, h]) => { const px = await artapp.engine.pixels(w, h, { clear: true, n: 1 }), g = new Function('x', 'y', 'return ' + f); let d = 0, t = 0; for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const [u, v] = g(x + .5, y + .5), a = px[(y * w + x) * 4 + 3], b = u > 0 && v > 0 && u < w && v < h ? px[(Math.floor(v) * w + Math.floor(u)) * 4 + 3] : a; d += Math.abs(a - b); t += a; } return d / t; }, [f, w, h]);
    await E(() => { artapp.engine.setPaper({ ...artapp.engine.paper, on: false }); for (const b of ['hb']) artapp.find(b).grainOn = false; });
    await set({ kind: 'lr' }); await L.pen(p, line(100, 100, 400, 300, .3, .9, .6)); ok(await alike('[1000-x,y]') < .02 && await ink(p, { x: 600, y: 100, w: 300, h: 200 }) > .01, 'left and right mirror each other, tilt included'); ok(await E(() => artapp.engine.undoStack.length) === 1, 'and undo as one stroke'); await undo(p);
    await set({ kind: 'both' }); await L.pen(p, line(100, 100, 400, 300, .5, .9)); ok(await alike('[x,800-y]') < .02 && await alike('[1000-x,800-y]') < .02, 'both ways gives four'); await undo(p);
    await set({ kind: 'round', n: 4, mirror: false }); await L.pen(p, line(520, 380, 600, 120, .5, .9)); ok(await alike('[500-(y-400),400+(x-500)]') < .05, 'round turns the stroke about the middle'); await undo(p);
    await set({ kind: 'round', n: 6, mirror: true }); await L.pen(p, line(520, 380, 560, 100, .5, .9)); const live = await ink(p, { x: 0, y: 0, w: 1000, h: 800 }); await undo(p); await set({ kind: 'off' }); await L.pen(p, line(520, 380, 560, 100, .5, .9)); const one = await ink(p, { x: 0, y: 0, w: 1000, h: 800 }); ok(live / one > 9 && live / one < 13, `six mirrored parts give twelve strokes (${(live / one).toFixed(1)})`); await undo(p);
    // eraser and fill
    await set({ kind: 'ud' }); await E(() => { artapp.setTool('fill'); artapp.settings.color = [.2, .5, .3]; artapp.setTool('pencil'); }); for (const y of [200, 600]) { await E(() => { artapp.guides.g.on = false; }); await L.pen(p, [[200, y - 60, 1], [320, y - 60, 1], [320, y + 60, 1], [200, y + 60, 1], [200, y - 64, 1]].flatMap((a, i, l) => i ? line(l[i - 1][0], l[i - 1][1], a[0], a[1], 1, 1, 1.05, 12) : [])); await E(() => { artapp.guides.g.on = true; }); }
    await E(() => artapp.setTool('fill')); const n0 = await E(() => artapp.engine.undoStack.length); await L.pen(p, [[260, 200, .5]]); await p.waitForFunction(n => artapp.engine.undoStack.length > n, n0); ok(await ink(p, { x: 220, y: 560, w: 80, h: 80 }) > .95 && await ink(p, { x: 220, y: 160, w: 80, h: 80 }) > .95, 'fill fills the mirrored place too');
    await E(() => { artapp.setTool('eraser'); artapp.settings.eraser = 'hard'; }); await L.pen(p, line(180, 200, 340, 200, 1, 1)); ok(await ink(p, { x: 230, y: 595, w: 60, h: 10 }) < .05, 'the eraser erases on both sides');
    // wet paint
    await E(() => artapp.closeDoc()); await small(p); await E(() => { Object.assign(artapp.guides.g.sym, { kind: 'lr', x: 240, y: 120, r: 0 }); artapp.guides.changed(); artapp.engine.setPaper({ ...artapp.engine.paper, on: false }); }); const zero = await L.sum(p); await wash(p, 'round', [.1, .2, .7], line(60, 60, 160, 170, .5, .8), { size: 40, gran: 0 }); await run(p, 2); await rest(p); if (process.env.SHOTS) await L.png(p, process.env.SHOTS + '/wet-lr.png');
    const d = await alike('[480-x,y]', 480, 240); ok(d < .25 && await ink(p, { x: 320, y: 60, w: 100, h: 110 }) > .05, `watercolour is mirrored, with its own natural edges (${(d * 100).toFixed(1)}% apart)`); await undo(p); ok(await L.sum(p) === zero, 'and undoes in one go');
    // moving the line
    await p.click('#guide'); await p.click('text=Move the symmetry line'); ok(await p.isVisible('#ctx >> text="Done"') && await p.isHidden('#panel'), 'moving the line is its own step'); const s = await L.sum(p), g = await E(() => { const q = artapp.guides.grips()[0]; return [q.x, q.y]; }); await p.mouse.move(...g); await p.mouse.down(); await p.mouse.move(g[0] + 80, g[1], { steps: 4 }); await p.mouse.up(); ok(await E(() => artapp.guides.g.sym.x) > 250 && await L.sum(p) === s, 'dragging the dot moves it'); await p.click('#ctx >> text="Reset"'); ok(await E(() => artapp.guides.g.sym.x) === 240, 'Reset puts it back'); await p.click('#ctx >> text="Done"'); ok(await E(() => !artapp.guides.adjusting && !artapp.guides.grips().length), 'and Done leaves nothing in the way');
  },
  async snap({ p }) {
    await fresh(p); const E = (f, a) => p.evaluate(f, a);
    // the shapes themselves
    const wob = (pts, k = 5) => pts.map(([x, y], i) => [x + Math.sin(i * 1.7) * k * .5 + Math.sin(i * .4) * k * .5, y + Math.cos(i * 1.3) * k * .5]), via = (c, n = 20) => c.slice(1).flatMap((b, i) => Array.from({ length: n }, (_, j) => [c[i][0] + (b[0] - c[i][0]) * j / n, c[i][1] + (b[1] - c[i][1]) * j / n])).concat([c.at(-1)]), arc = (a, b, r, from, to, n = 60) => Array.from({ length: n + 1 }, (_, i) => { const t = from + (to - from) * i / n, u = a * Math.cos(t), v = b * Math.sin(t); return [300 + Math.cos(r) * u - Math.sin(r) * v, 300 + Math.sin(r) * u + Math.cos(r) * v]; });
    const cases = { line: via([[100, 100], [400, 180]]), circle: arc(120, 112, 0, .3, 6.5), oval: arc(180, 80, .5, 1, 7.4), square: via([[100, 100], [300, 104], [296, 306], [98, 300], [102, 108]]), rectangle: via([[100, 100], [420, 108], [414, 260], [96, 254], [101, 96]]), triangle: via([[200, 80], [340, 320], [60, 300], [196, 92]]), turned: via([[300, 100], [440, 240], [300, 384], [158, 246], [294, 104]]), scribble: via([[100, 100], [300, 110], [100, 130], [300, 150], [100, 170], [300, 190], [100, 210]]), curve: arc(150, 150, 0, 0, 2.6), wave: Array.from({ length: 60 }, (_, i) => [i * 6, 200 + Math.sin(i / 6) * 50]), eight: Array.from({ length: 80 }, (_, i) => [300 + Math.sin(i / 79 * 6.28) * 120, 300 + Math.sin(i / 79 * 12.56) * 80]) };
    const got = await E(async c => { const { recognise } = await import('/js/shapes.js'); return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, recognise(v)?.kind || null])); }, Object.fromEntries(Object.entries(cases).map(([k, v]) => [k, wob(v)]))); console.log('  ', JSON.stringify(got));
    assert.deepEqual(got, { line: 'line', circle: 'circle', oval: 'oval', square: 'square', rectangle: 'rectangle', triangle: 'triangle', turned: 'square', scribble: null, curve: null, wave: null, eight: null }); ok(true, 'rough shapes are recognised, and scribbles, waves and curves are left alone');
    // with a pen
    const stay = (on = 'pencil') => p.waitForFunction(() => artapp.input.stroke?.snap, null, { timeout: 8000 }), up = () => E(() => { const c = document.getElementById('c'); c.dispatchEvent(new PointerEvent('pointerup', { pointerId: 5, pointerType: 'pen', button: 0, bubbles: true })); });
    const rough = wob(cases.circle, 8).map(([x, y], i) => [x, y, .3 + i / 150]); await L.pen(p, rough, { keep: true }); await stay(); const edge = () => E(async () => { const px = await artapp.engine.pixels(1000, 800, { clear: true, n: 1 }); let a = 1e9, b = 0, X = 0, Y = 0, n = 0, x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0; for (let y = 0; y < 800; y++) for (let x = 0; x < 1000; x++) if (px[(y * 1000 + x) * 4 + 3] > 50) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); n++; } X = (x0 + x1) / 2; Y = (y0 + y1) / 2; for (let y = 0; y < 800; y++) for (let x = 0; x < 1000; x++) if (px[(y * 1000 + x) * 4 + 3] > 50) { const d = Math.hypot(x - X, y - Y); a = Math.min(a, d); b = Math.max(b, d); } return [a, b, n]; });
    console.log('   ', await E(() => { const s = artapp.input.stroke.snap.now; return [s.kind, s.path.total, ...s.mid].map(v => +v ? Math.round(v) : v).join(' '); })); await up(); if (process.env.SHOTS) await L.png(p, process.env.SHOTS + '/snap.png'); const c = await edge(); ok(c[1] - c[0] < 9 && c[2] > 800, `holding still turns it into a circle (radius ${c[0].toFixed(0)} to ${c[1].toFixed(0)})`); ok(await E(() => artapp.engine.undoStack.length) === 1, 'as one undo step'); await undo(p); await L.pen(p, rough, { keep: true }); await stay(); const lift = await E(async () => { const e = artapp.engine, look = async () => { const enc = e.dev.createCommandEncoder(); if (e.live) e.resolve(enc); e.dev.queue.submit([enc.finish()]); const t = e.tex(1000, 800, 'rgba8unorm'), q = e.dev.createCommandEncoder(); e.showPass(q, 'file', t.v, e.uni(e.showData({ a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 }, 1, { n: 1 })), false); const b = e.dev.createBuffer({ size: 4096 * 800, usage: 9 }); q.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: 4096 }, [1000, 800]); e.dev.queue.submit([q.finish()]); await b.mapAsync(1); return new Uint8Array(b.getMappedRange()).slice(); }, a = await look(); artapp.input.finish(false); const b = await look(); let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; }); ok(lift <= 3, `and looks the same when the pen lifts (${lift})`); await undo(p); ok(await ink(p, { x: 0, y: 0, w: 1000, h: 800 }) === 0, 'which takes it all away');
    await L.pen(p, rough, { keep: true }); await stay(); await E(() => { const { app } = artapp, d = document.getElementById('c'), q = artapp.input.stroke.snap.from, [x, y] = app.view.toScreen(300 + (q[0] - 300) * 1.5, 300 + (q[1] - 300) * 1.5); d.dispatchEvent(new PointerEvent('pointermove', { pointerId: 5, pointerType: 'pen', clientX: x / app.dpr, clientY: y / app.dpr, pressure: .5, buttons: 1, bubbles: true })); }); await up(); const big = await edge(); ok(big[0] > c[0] * 1.35 && big[1] - big[0] < 9, `moving while you hold resizes it (${big[0].toFixed(0)})`); await undo(p);
    await L.pen(p, rough); await p.waitForTimeout(900); const loose = await edge(); ok(loose[1] - loose[0] > 9, 'lifting straight away keeps your own line'); await undo(p);
    await E(() => { artapp.settings.snapShape = false; }); await L.pen(p, rough, { keep: true }); await p.waitForTimeout(1200); ok(!await E(() => artapp.input.stroke.snap), 'it can be switched off'); await up(); await undo(p); await E(() => { artapp.settings.snapShape = true; });
    // symmetry with it, then wet paint
    await E(() => { Object.assign(artapp.guides.g.sym, { kind: 'lr', x: 500 }); }); await L.pen(p, rough, { keep: true }); await stay(); await up(); ok(Math.abs(await ink(p, { x: 0, y: 0, w: 500, h: 800 }) / await ink(p, { x: 500, y: 0, w: 500, h: 800 }) - 1) < .05, 'and works with symmetry'); await undo(p); await E(() => { artapp.guides.g.sym.kind = 'off'; });
    const pale = await L.sum(p); await E(() => { artapp.setTool('water'); artapp.settings.water = 'round'; artapp.find('round').size = 24; }); await L.pen(p, rough, { keep: true }); await stay(); await up(); await rest(p); ok(await ink(p, { x: 292, y: 176, w: 16, h: 16 }) > .1 && await ink(p, { x: 260, y: 260, w: 80, h: 80 }) < .02 && await E(() => artapp.engine.undoStack.length) === 1, 'watercolour snaps as well'); await undo(p); ok(await L.sum(p) === pale, 'and undoes cleanly');
    await L.pen(p, rough, { keep: true }); await stay(); await E(() => { const { app } = artapp, d = document.getElementById('c'), [x, y] = app.view.toScreen(600, 300); d.dispatchEvent(new PointerEvent('pointermove', { pointerId: 5, pointerType: 'pen', clientX: x / app.dpr, clientY: y / app.dpr, pressure: .5, buttons: 1, bubbles: true })); }); await up(); await rest(p); const n = await E(() => artapp.engine.undoStack.length), wide = await ink(p, { x: 0, y: 0, w: 1000, h: 800 }); await undo(p); ok(n === 1 && wide > .01 && await L.sum(p) === pale, 'resizing wet paint leaves one clean step');
  },
  async perspective({ p }) {
    await fresh(p); const E = (f, a) => p.evaluate(f, a), cols = depth(p); await E(() => { artapp.settings.snapShape = false; Object.assign(artapp.app.brush(), { size: 6 }); });
    await E(() => { const G = artapp.guides.g.grid; G.kind = '2'; G.v = [[-300, 300], [1300, 300], [500, 2000]]; artapp.guides.changed(); });
    await L.pen(p, line(200, 600, 600, 455, .7, .7, 1.05, 60, 14)); const at = async x => { const w = await cols(x); return w && (w[0] + w[1]) / 2; }, y5 = await at(500), want = 600 + (300 - 600) * (500 - 200) / (1300 - 200); ok(Math.abs(y5 - want) < 3, `a rough stroke runs to the vanishing point (${y5} against ${want.toFixed(0)})`); await undo(p);
    await L.pen(p, line(400, 200, 412, 600, .7, .7, 1.05, 60)); const v1 = await cols(400); ok(v1 && v1[1] - v1[0] > 280, 'an upright stroke stays upright'); await undo(p);
    await L.pen(p, [[700, 700, .7], [701, 700, .7]]); ok(await ink(p, { x: 692, y: 692, w: 16, h: 16 }) > .02, 'a tap still leaves a dot'); await undo(p);
    await E(() => { artapp.guides.g.grid.follow = false; }); await L.pen(p, line(200, 600, 600, 640, .7, .7)); ok(Math.abs(await at(500) - 630) < 4, 'following can be switched off, leaving only the lines'); await undo(p); await E(() => { artapp.guides.g.grid.follow = true; });
    const s0 = await L.sum(p); ok(s0 === await E(async () => { const o = artapp.guides.g; artapp.guides.g = null; const d = artapp.doc, h = await crypto.subtle.digest('SHA-256', await artapp.engine.pixels(d.w, d.h, { n: 1 })); artapp.guides.g = o; return [...new Uint8Array(h)].slice(0, 8).map(x => x.toString(16)).join(''); }), 'the grid is never part of the picture');
    // from pictures whose answer is known
    const street = yaw => E(async yaw => { const c = new OffscreenCanvas(1000, 800), g = c.getContext('2d'), f = 850, P = (x, y, z) => { const a = Math.cos(yaw) * x - Math.sin(yaw) * z, b = Math.sin(yaw) * x + Math.cos(yaw) * z; return b > .1 ? [500 + f * a / b, 400 + f * y / b] : null; }, quad = (ps, col) => { const q = ps.map(v => P(...v)); if (q.some(v => !v)) return; g.fillStyle = col; g.beginPath(); q.forEach((v, i) => i ? g.lineTo(...v) : g.moveTo(...v)); g.fill(); }; g.fillStyle = '#c8cdd2'; g.fillRect(0, 0, 1000, 800);
      for (let i = 0; i < 6; i++) for (const s of [-1, 1]) { const z = 4 + i * 5; quad([[s * 3, -6, z], [s * 3, 1.5, z], [s * 3, 1.5, z + 4], [s * 3, -6, z + 4]], '#826e5a'); for (let k = 0; k < 3; k++) for (let m = 0; m < 3; m++) quad([[s * 3, -5 + k * 2, z + .4 + m * 1.2], [s * 3, -4 + k * 2, z + .4 + m * 1.2], [s * 3, -4 + k * 2, z + 1.1 + m * 1.2], [s * 3, -5 + k * 2, z + 1.1 + m * 1.2]], '#28323c'); }
      const u = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: .85 })).arrayBuffer()); return [...u]; }, yaw);
    const photo = async yaw => { await E(() => { artapp.guides.g.grid.kind = 'off'; artapp.guides.changed(); }); const bytes = await street(yaw); await p.click('#guide'); const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('text="Photo…"')]); await fc.setFiles({ name: 'street.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes) }); await p.waitForFunction(() => artapp.guides.adjusting); return E(() => ({ kind: artapp.guides.g.grid.kind, v: artapp.guides.g.grid.v, n: artapp.engine.layers.length })); };
    const one = await photo(0); ok(one.kind === '1' && Math.hypot(one.v[0][0] - 500, one.v[0][1] - 400) < 8 && one.n === 2, `a photo down a street gives one point (${one.v[0].map(Math.round)})`); await p.click('#ctx >> text="Done"');
    const two = await photo(.5), x1 = 500 - 850 * Math.tan(.5), x2 = 500 + 850 / Math.tan(.5); console.log('   found', JSON.stringify(two.v), 'true', x1, x2); ok(two.kind === '2' && Math.abs(two.v[0][0] - x1) < 25, 'a photo at an angle gives two, the clear one in the right place'); await p.screenshot({ path: (process.env.SHOTS || dir) + '/photo.png' });
    const view = await E(() => artapp.guides.before && artapp.guides.before.s), dot = await E(() => { const g = artapp.guides.grips().find(g => g.id === 'v1'); return [g.x, g.y, innerWidth, innerHeight]; }); ok(dot[0] > 0 && dot[0] < dot[2] && dot[1] > 0 && dot[1] < dot[3], 'both points can be reached on the screen'); await p.click('#ctx >> text="Done"'); ok(Math.abs(await E(() => artapp.view.s) - view) < 1e-9, 'and the view goes back afterwards');
    await E(async () => { artapp.engine.addLayer('empty'); artapp.guides.g.grid.kind = 'off'; await artapp.guides.find(true); }); ok(await E(() => artapp.guides.g.grid.kind === '2' && artapp.guides.adjusting) && await p.isVisible('text=No clear straight lines'), 'a picture without lines says so and offers a grid to place by eye'); await p.click('#ctx >> text="Done"');
  },
  // Charcoal, picture tips, and brush texture against paper texture.
  async dry({ p }) {
    await fresh(p); const E = (f, a) => p.evaluate(f, a), use = (id, o = {}) => E(([id, o]) => { artapp.setTool(artapp.find(id).kind); artapp.useBrush(artapp.find(id)); Object.assign(artapp.find(id), o); }, [id, o]);
    const ids = await E(async () => { const m = await import('/js/brushes.js'), t = await import('/js/tips.js'), all = [...m.PENCILS, ...m.CHARCOALS, ...m.WATERS, ...m.ERASERS, ...m.SMUDGES]; return { ids: all.map(b => b.id), off: all.filter(b => b.tip && Math.abs(Math.log((b.aspect || 1) / (t.tip(b.tip).w / t.tip(b.tip).h))) > .06).map(b => b.id), dry: [...m.PENCILS, ...m.CHARCOALS].map(b => b.id) }; });
    ok(new Set(ids.ids).size === ids.ids.length, 'no two brushes share an id'); ok(!ids.off.length, 'tips keep their proportions ' + ids.off);
    // roughness of a flat patch of tone, with each texture on and off by itself
    const patch = async (id, brushOn, paperOn, feels = true) => { await use(id, { grainOn: brushOn, paperOn: feels, size: 90, jFlow: 0, flow: .06, pFlow: 0 }); await E(on => { artapp.engine.setPaper({ ...artapp.engine.paper, on, show: false, type: 'medium' }); }, paperOn); for (let i = 0; i < 3; i++) await L.pen(p, line(150, 400 + i * 14, 850, 400 + i * 14, .42, .42, 1.4)); const v = await E(async () => { const px = await artapp.engine.pixels(160, 24, { origin: [420, 402], clear: true }), a = []; for (let i = 3; i < px.length; i += 4) a.push(px[i] / 255); const m = a.reduce((x, y) => x + y) / a.length; return { m, dev: Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) }; }); for (let i = 0; i < 3; i++) await undo(p); return v; };
    for (const id of ['2b', 'cpencil']) { const none = await patch(id, false, false), br = await patch(id, true, false), pa = await patch(id, false, true), deaf = await patch(id, false, true, false); console.log('  ', id, none, br, pa, deaf); ok(none.dev < .03 && br.dev > none.dev * 2.5 && pa.dev > none.dev * 2.5, `${id}: brush texture and paper texture each work alone, and both can be off`); ok(Math.abs(deaf.dev - none.dev) < .01, `${id}: can ignore the paper`); }
    const clear = await L.sum(p); for (const id of ids.dry) { await use(id, { grainOn: true }); const a = await L.sum(p); await L.pen(p, line(200, 200, 800, 260, .6, .6)); const b = await L.sum(p); assert(b !== a, id + ' leaves a mark'); await undo(p); assert.equal(await L.sum(p), a, id + ' undoes'); } ok(await L.sum(p) === clear, 'every pencil and charcoal draws and undoes');
    await use('chalk', { size: 40 }); await L.pen(p, [[500, 400, .7]]); ok(await ink(p, { x: 480, y: 380, w: 40, h: 40 }) > .1, 'a tap with a charcoal leaves a mark'); await undo(p);
    await use('block', {}); await E(() => { artapp.guides.g.sym.kind = 'lr'; artapp.guides.changed(); }); await L.pen(p, line(100, 200, 400, 420, .7, .7)); const L1 = await ink(p, { x: 100, y: 200, w: 300, h: 220 }), R1 = await ink(p, { x: 600, y: 200, w: 300, h: 220 }); ok(L1 > .05 && Math.abs(L1 - R1) < .02, `picture tips are mirrored by symmetry (${L1.toFixed(3)}, ${R1.toFixed(3)})`);
  },
  async smudge({ p, reopen }) {
    await fresh(p); const E = (f, a) => p.evaluate(f, a), blank = await L.sum(p), at = (x, y, s = 16) => ink(p, { x, y, w: s, h: s }), use = (id, o = {}) => E(([id, o]) => { const b = artapp.find(id); artapp.setTool(b.kind); artapp.useBrush(b); Object.assign(b, o); }, [id, o]);
    await use('finger'); await L.pen(p, line(200, 200, 400, 200, .6, .6)); ok(await L.sum(p) === blank && await p.isVisible('text=nothing on this layer to smudge') && await E(() => artapp.engine.undoStack.length) === 0, 'an empty layer says there is nothing to smudge');
    await use('8b', { size: 60 }); for (let i = 0; i < 5; i++) await L.pen(p, line(200, 200 + i * 20, 400, 200 + i * 20, 1, 1)); const drawn = await L.sum(p), n = await E(() => artapp.engine.undoStack.length), all0 = await ink(p, { x: 0, y: 0, w: 1000, h: 800 });
    await use('finger', { opacity: .7 }); await L.pen(p, line(350, 240, 600, 240, .8, .8)); const far = await at(480, 232), all1 = await ink(p, { x: 0, y: 0, w: 1000, h: 800 }); console.log('   dragged', far, 'total', all0, all1); ok(far > .03 && far < .95 && await at(480, 400) === 0, 'paint is dragged along the stroke and nowhere else'); ok(Math.abs(all1 / all0 - 1) < .2, 'about as much paint as before'); ok(await E(() => artapp.engine.undoStack.length) === n + 1, 'one undo step');
    const one = await L.sum(p); await undo(p); ok(await L.sum(p) === drawn, 'undo gives back exactly the drawing'); await redo(p); ok(await L.sum(p) === one, 'and redo the smudge');
    await undo(p); await use('finger', { opacity: .1 }); await L.pen(p, line(350, 240, 600, 240, .8, .8)); ok(await at(480, 232) < far / 2, 'less strength drags less far'); await undo(p);
    await L.pen(p, line(350, 240, 600, 240, .8, .8), { keep: true }); await E(() => artapp.input.finish(true)); ok(await L.sum(p) === drawn, 'a dropped stroke leaves no trace');
    // selection, locked transparency, symmetry, mask, groups with other blend modes
    await use('finger', { opacity: .7 }); await E(() => { const s = new Uint8Array(800000); for (let y = 0; y < 800; y++) s.fill(255, y * 1000, y * 1000 + 450); artapp.engine.setSel(s); }); await L.pen(p, line(350, 240, 600, 240, .8, .8)); ok(await at(430, 232) > .05 && await at(470, 232) === 0, 'smudging stays inside a selection'); await undo(p); await E(() => artapp.engine.setSel(null));
    while (await E(() => artapp.engine.undoStack.length) > n) await undo(p);
    await E(() => { artapp.engine.layer.lock = true; }); await L.pen(p, line(350, 240, 600, 240, .8, .8)); ok(await at(480, 232) === 0, 'locked transparency keeps the shape'); await undo(p); await E(() => { artapp.engine.layer.lock = false; });
    await E(() => { artapp.guides.g.sym.kind = 'lr'; artapp.guides.changed(); }); await L.pen(p, line(350, 240, 430, 240, .8, .8)); const q = await at(420, 232); ok(q > .1 && await at(565, 232) < .02, 'with symmetry each side carries its own paint'); await undo(p); await E(() => { artapp.guides.g.sym.kind = 'off'; artapp.guides.changed(); });
    await E(() => { artapp.engine.setBlend ? artapp.engine.setBlend(artapp.engine.layer, 'overlay') : artapp.engine.layer.blend = 'multiply'; artapp.engine.compose(); }); const s1 = await L.sum(p); await L.pen(p, line(350, 240, 600, 240, .8, .8)); ok(await L.sum(p) !== s1, 'works on a blended layer');
    // over wet paint, then saved and opened again
    await wash(p, 'round', [.7, .1, .1], line(200, 600, 400, 600, .8, .8), { size: 60 }); await use('finger'); await L.pen(p, line(350, 600, 600, 600, .8, .8)); ok(await E(() => !artapp.engine.wet.own) && await at(450, 592) > .02, 'wet paint is dried first, then smudged');
    const end = await L.sum(p); await E(() => artapp.saveNow()); ({ p } = await reopen()); await p.waitForFunction(() => !!window.artapp?.doc); ok(await L.sum(p) === end, 'a smudged drawing opens again exactly');
  },
  // Changing brushes, getting back to the originals, and settings from before the editor existed.
  async editor({ p, ctx, url, reopen }) {
    const E = (f, a) => p.evaluate(f, a); await fresh(p);
    await E(() => { localStorage.setItem('artapp-settings', JSON.stringify({ tips: true, pencil: '4b', brushes: { '4b': { size: 9, opacity: .7, grainOn: true, grain: .7, grainScale: 1, smoothing: .15 }, hb: { size: 3.4, opacity: 1, grainOn: false, grain: .6, grainScale: 1, smoothing: .15 } }, layout: 'touch' })); }); await p.reload(); await p.waitForFunction(() => !!window.artapp?.doc); const F = (f, a) => p.evaluate(f, a), shot = n => process.env.SHOTS && p.waitForTimeout(900).then(() => p.screenshot({ path: process.env.SHOTS + '/' + n + '.png' }));
    ok(await F(() => { const b = artapp.app.brush(), h = artapp.find('hb'); return b.id === '4b' && b.size === 9 && b.opacity === .7 && b.flow === .85 && b.paperOn === true && h.grainOn === false; }), 'settings from the older version still apply');
    await p.click('#pencil'); ok(await p.isVisible('#editBrush') && await p.locator('.brush').count() === 10, 'the panel lists the pencils'); await shot('panel');
    await p.click('#panel .seg >> text="Charcoal"'); ok(await F(() => artapp.app.brush().id) === 'vine', 'choosing Charcoal picks one up'); await shot('charcoal'); await p.click('#panel .seg >> text="Pencils"'); await p.click('.brush:has-text("4B")');
    await p.click('#editBrush'); ok(await p.isVisible('.pad') && await p.isHidden('.changed'), 'the editor opens, with nothing changed'); await shot('editor');
    const slide = (label, v) => F(([l, v]) => { const r = [...document.querySelectorAll('#panel .row')].find(r => r.firstChild.textContent === l).querySelector('input'); r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); }, [label, v]);
    await slide('Soft edge', .1); await slide('Paint in each mark', .3); ok(await p.isVisible('.changed') && await F(() => artapp.find('4b').soft === .1 && JSON.parse(localStorage['artapp-settings']).brushes['4b'].flow === .3), 'changes are kept and marked');
    await p.waitForFunction(() => document.querySelector('.pad').getContext('2d').getImageData(5, 5, 1, 1).data[3] === 255); const padSum = () => F(() => { const c = document.querySelector('.pad'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += 255 - d[i]; return s; });
    const box = await p.locator('.pad').boundingBox(), before = await L.sum(p); await p.mouse.move(box.x + 20, box.y + 30); await p.mouse.down(); await p.mouse.move(box.x + 250, box.y + 90, { steps: 12 }); await p.mouse.up(); await p.waitForTimeout(500); const a1 = await padSum(); await slide('Paint in each mark', 1); await p.waitForTimeout(500); const a2 = await padSum(); ok(a2 > a1 * 1.03 && await L.sum(p) === before, `the same try-out marks follow each change, and the drawing is untouched (${a1}, ${a2})`);
    await p.click('#undoBrush'); await p.waitForSelector('.changed', { state: 'hidden' }); ok(await F(() => { const b = artapp.find('4b'); return b.soft === .6 && b.flow === .85 && b.size === 6 && !JSON.parse(localStorage['artapp-settings']).brushes['4b']; }), 'one tap puts it back to the original');
    await slide('Soft edge', .2); await p.click('#saveAs'); await p.waitForSelector('text=Saved as My 4B'); ok(await F(() => { const b = artapp.app.brush(); return b.own && b.name === 'My 4B' && b.soft === .2 && artapp.find('4b').soft === .6; }), 'saving as a new brush leaves the original as it was');
    await p.click('.morebrush summary'); await F(() => { const s = [...document.querySelectorAll('#panel select')].find(s => s.getAttribute('aria-label') === 'Shape'); s.value = 'crumb'; s.dispatchEvent(new Event('change')); }); await slide('Scatter', 1); await slide('Marks at a time', 3); await shot('more'); await F(() => { document.getElementById('panel').scrollTop = 700; }); await shot('more2');
    const labels = await F(() => [...document.querySelectorAll('#panel .row>span')].map(x => x.textContent)); ok(labels.includes('Brush texture') && labels.includes('Feels the paper'), 'brush and paper texture are separate switches here too');
    await F(() => artapp.show(null)); await L.pen(p, line(200, 300, 800, 330, .7, .7)); const drawn = await L.sum(p); ok(drawn !== before && await ink(p, { x: 480, y: 290, w: 60, h: 60 }) > .01, 'and it draws');
    await F(async () => { artapp.own.flush(); await artapp.saveNow(); }); await p.waitForTimeout(300); ({ p } = await reopen()); await p.waitForFunction(() => !!window.artapp?.doc); ok(await p.evaluate(() => { const b = artapp.own.mine[0]; artapp.useBrush(b); return b.name === 'My 4B' && b.tip === 'crumb' && b.count === 3; }) && await L.sum(p) === drawn, 'the new brush is there after a force-close, and the drawing is the same');
    await p.click('#pencil'); await p.click('#editBrush'); await p.click('#dropBrush'); await p.waitForSelector('text=My 4B deleted'); ok(await p.evaluate(() => !artapp.own.mine.length && !!artapp.app.brush()), 'a deleted brush is replaced by a built-in one'); await p.click('#toast button'); await p.waitForFunction(() => artapp.app.brush().name === 'My 4B'); ok(true, 'and Undo brings it back');
    await p.evaluate(() => { artapp.find('2h').soft = 0; artapp.useBrush(artapp.find('2h')); artapp.show('brush', true); }); await p.click('#resetAll'); await p.click('#dlg .main'); ok(await p.evaluate(() => artapp.find('2h').soft === .45 && artapp.own.mine.length === 1), 'resetting the built-in brushes keeps your own');
    for (const t of ['smudge', 'water', 'eraser']) { await p.evaluate(t => { artapp.show(null); artapp.setTool(t); artapp.show('brush'); }, t); await p.click('#editBrush'); await p.waitForTimeout(700); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/edit-${t}.png` }); } ok(await p.isVisible('.pad'), 'the editor opens for smudge, watercolour and eraser');
  },
  // Brushes from artwork and from files.
  async brushes({ p }) {
    await fresh(p); const E = (f, a) => p.evaluate(f, a), shot = n => process.env.SHOTS && p.waitForTimeout(900).then(() => p.screenshot({ path: process.env.SHOTS + '/' + n + '.png' }));
    await E(() => { const b = artapp.find('8b'); artapp.setTool('pencil'); artapp.useBrush(b); b.size = 14; b.grainOn = false; artapp.engine.setPaper({ ...artapp.engine.paper, on: false }); }); // an L shape, so a flipped or turned tip would show
    await L.pen(p, line(300, 200, 300, 400, 1, 1)); await L.pen(p, line(300, 400, 380, 400, 1, 1));
    await p.click('#pencil'); await p.click('#newBrush'); await shot('new'); await p.click('text=From this layer'); await p.waitForSelector('.tipbig'); await shot('tip'); await p.click('#dlg .seg >> text="Separate prints"'); await p.fill('#dlg input[type=text]', 'Corner'); await p.click('#dlg .main'); await p.waitForFunction(() => artapp.app.brush().name === 'Corner'); ok(true, 'artwork becomes a brush'); await shot('made');
    await E(() => { artapp.show(null); const b = artapp.app.brush(); b.size = 200; b.jAngle = 0; }); const b0 = await E(() => artapp.engine.undoStack.length); await L.pen(p, [[700, 400, .8]]);
    const [stem, foot, gap] = [await ink(p, { x: 655, y: 350, w: 14, h: 60 }), await ink(p, { x: 690, y: 484, w: 20, h: 12 }), await ink(p, { x: 710, y: 330, w: 40, h: 80 })]; console.log('   print', stem, foot, gap); ok(stem > .5 && foot > .4 && gap < .02, 'a tap prints it the right way round'); await undo(p);
    await L.pen(p, line(200, 600, 900, 600, .6, .6)); ok(await E(() => artapp.engine.undoStack.length) === b0 + 1, 'a stroke of prints is one undo step'); await undo(p);
    // an old-style brush file made here: a half-black square, and a round brush
    const u16 = v => [v >> 8 & 255, v & 255], u32 = v => [v >>> 24, v >> 16 & 255, v >> 8 & 255, v & 255], W = 40, H = 20, px = Array.from({ length: W * H }, (_, i) => i % W < 20 ? 255 : 0), name = [...'Half'].flatMap(c => u16(c.charCodeAt(0)));
    const s = [...u32(0), ...u16(25), ...u32(4), ...name, 0, ...u16(0), ...u16(0), ...u16(H), ...u16(W), ...u32(0), ...u32(0), ...u32(H), ...u32(W), ...u16(8), 0, ...px], r = [...u32(0), ...u16(30), ...u16(24), ...u16(50), ...u16(45), ...u16(80)], abr = Buffer.from([...u16(2), ...u16(2), ...u16(2), ...u32(s.length), ...s, ...u16(1), ...u32(r.length), ...r]);
    const bring = async (name, buffer) => { await p.waitForTimeout(100); await E(() => artapp.show(null)); await p.click('#pencil'); await p.click('#newBrush'); const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('text=Import brushes')]); await fc.setFiles({ name, mimeType: 'application/octet-stream', buffer }); };
    await bring('Old set.abr', abr); await p.waitForSelector('.cells'); ok(await p.locator('.cell').count() === 2, 'a Photoshop brush file shows what is in it'); await shot('import'); await p.click('#dlg .main'); await p.waitForFunction(() => artapp.own.mine.length === 3);
    ok(await E(() => { const [a, b] = artapp.own.mine; return a.name === 'Half' && a.pack === 'Old set' && a.gap === .25 && !!a.tip && b.size === 24 && b.round === .5 && b.angle === -45 && Math.abs(b.soft - .2) < 1e-6 && typeof b.grainOn === 'boolean' && typeof b.paperOn === 'boolean'; }), 'names, size, spacing, roundness, angle and hardness come across, each with both textures');
    if (process.env.ABR) for (const f of fs.readdirSync(process.env.ABR)) { const n = await E(() => artapp.own.mine.length); await bring(f + '.abr', fs.readFileSync(path.join(process.env.ABR, f, 'src.abr'))); await p.waitForSelector('.cells'); await shot('abr-' + f); await p.click('#dlg .main'); await p.waitForFunction(n => artapp.own.mine.length > n && !document.getElementById('dlg').open, n); console.log('   ', f, await E(() => { const { first, ...b } = artapp.app.brush(); return JSON.stringify(b); })); await E(() => artapp.show(null)); await L.pen(p, line(150, 600, 850, 640, .2, .9, 1.2, 60, 20)); ok(await ink(p, { x: 600, y: 560, w: 200, h: 140 }) > .003, f + ' draws'); if (process.env.SHOTS) await L.png(p, process.env.SHOTS + '/ink-' + f + '.png'); await undo(p); }
    await bring('bad.abr', Buffer.from('nothing useful')); await p.waitForSelector('#toast:not([hidden]) >> text=/brush file/'); ok(await p.isHidden('.cells'), 'a file that is not a brush says so');
    // out to a file and back
    const n = await E(() => artapp.own.mine.length); await E(() => artapp.show(null)); await p.click('#pencil'); await p.click('#newBrush'); const [d] = await Promise.all([p.waitForEvent('download'), p.click('text=Save all my brushes')]); const file = fs.readFileSync(await d.path()); ok(d.suggestedFilename() === 'My brushes.artbrushes', 'all your brushes go into one file');
    const was = await E(async () => { const o = artapp.own, b = o.mine.find(b => b.name === 'Corner'), t = await import('/js/tips.js'), s = t.TIPS.get(b.tip); for (const x of [...o.mine]) await o.remove(x); return { w: s.w, h: s.h, sum: s.data.reduce((a, v) => a + v, 0) }; }); await bring('My brushes.artbrushes', file); await p.waitForSelector('.cells'); await p.click('#dlg .main'); await p.waitForFunction(n => artapp.own.mine.length === n, n);
    ok(await E(async was => { const b = artapp.own.mine.find(b => b.name === 'Corner'), t = await import('/js/tips.js'); await artapp.own.ready(b); const s = t.TIPS.get(b.tip); return s.w === was.w && s.h === was.h && s.data.reduce((a, v) => a + v, 0) === was.sum; }, was), 'and come back the same from it');
    await p.evaluate(() => { artapp.show(null); artapp.useBrush(artapp.own.mine.find(b => b.name === 'Corner')); }); await p.click('#pencil'); await shot('mine'); await p.click('#editBrush'); await p.click('#panel .seg >> text="Smudge"'); ok(await E(() => artapp.tool === 'smudge' && artapp.app.brush().name === 'Corner' && artapp.app.brush().kind === 'smudge'), 'a brush of your own can smudge instead');
  },
  async adjust({ p, reopen }) {
    await small(p); const E = (f, a) => p.evaluate(f, a), near = (a, b, t = 2) => b.every((v, i) => Math.abs(v - a[i]) <= t), shot = async n => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
    const help = p => p.evaluate(() => { window.img = (r, g, b, a, w = 480, h = 240) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) d.set([r, g, b, a], i); return { width: w, height: h, data: d }; }; window.at = async (x = 100, y = 100, o = {}) => [...await artapp.engine.pixels(1, 1, { origin: [x, y], ...o })].slice(0, 4); }); await help(p);
    await E(() => { const e = artapp.engine; e.setPaper({ ...e.paper, on: false, show: false, color: [1, 1, 1] }); e.putImage(e.layer, img(200, 60, 40, 255, 240, 240)); e.addImage('Blue', img(40, 60, 200, 255, 200, 100), 40, 0); });
    const plain = await L.sum(p); await E(() => artapp.engine.addAdjust('hue', 'Hue and saturation')); ok(await L.sum(p) === plain, 'a new adjustment changes nothing');
    const set = a => E(a => { const e = artapp.engine, l = e.layer; e.setAdjust(l, l.adjust, { kind: l.adjust.kind, ...a }); }, a), get = (x, y) => E(([x, y]) => at(x, y), [x, y]);
    await set({ all: [120, 0, 0] }); ok(near(await get(20, 200), [40, 200, 60]) && near(await get(100, 50), [200, 40, 60]) && near(await get(400, 200), [255, 255, 255]), 'turning the hue by 120° moves red to green and blue to red, and leaves white alone');
    await set({ all: [0, -100, 0] }); const g = await get(20, 200); ok(Math.max(...g.slice(0, 3)) - Math.min(...g.slice(0, 3)) <= 1, 'no saturation is grey');
    await set({ all: [0, 0, 0], blues: [0, -100, 0] }); const b = await get(100, 50); ok(near(await get(20, 200), [200, 60, 40]) && b[2] - b[0] < 40, 'one range of colours can change on its own');
    await undo(p); ok((await get(20, 200)).slice(0, 3).join() === g.slice(0, 3).join(), 'each change can be undone'); await undo(p); await undo(p); ok(await L.sum(p) === plain, 'back to the start'); await redo(p);
    await E(() => artapp.engine.setClip(artapp.engine.layer, true)); ok(near(await get(20, 200), [200, 60, 40]) && near(await get(100, 50), [200, 40, 60]), 'clipped, it changes only the layer below');
    await E(() => artapp.engine.setClip(artapp.engine.layer, false)); await E(() => { const e = artapp.engine; e.setSel(new Uint8Array(480 * 240).map((_, i) => i % 480 < 60 ? 255 : 0)); e.addMask(); e.onMask = false; }); ok(near(await get(20, 200), [40, 200, 60]) && near(await get(100, 200), [200, 60, 40]), 'a mask chooses where it works');
    await E(() => { const e = artapp.engine; e.setOpacity(e.layer, 1, .5); }); ok(near(await get(20, 200), [120, 130, 50]), 'its opacity fades it');
    const clear = await E(() => at(400, 200, { clear: true })); ok(clear[3] === 0, 'empty parts stay empty');
    // the other kinds
    await E(() => { const e = artapp.engine; e.active = 1; e.compose(); e.addAdjust('bright', 'Light'); }); await set({ b: 60, c: 20 }); const li = await get(100, 200); ok(li[0] > 215 && li[1] > 70 && (await get(400, 200))[0] === 255, 'brightness lifts colours without cutting off white');
    await E(() => artapp.engine.addAdjust('balance', 'Warm')); await set({ low: [0, 0, 0], mid: [40, 0, -40], high: [0, 0, 0], keep: false }); const wa = await get(100, 200); ok(wa[2] < li[2] && wa[0] >= li[0], 'colour balance warms the midtones');
    // drawing on one goes to its mask
    await E(() => { artapp.setTool('pencil'); }); const s0 = await L.sum(p); await L.pen(p, line(20, 20, 300, 200, .8, .8)); ok(await L.sum(p) === s0 && await p.isVisible('text=Add a mask'), 'drawing on an adjustment explains itself'); await p.click('#toast button'); ok(await E(() => artapp.engine.onMask), 'and offers a mask');
    await E(() => { artapp.setTool('eraser'); artapp.settings.eraser = 'hard'; }); await L.pen(p, line(60, 200, 200, 200, .9, .9)); ok(near(await get(100, 200), li), 'erasing on the mask takes the change away there'); await E(() => { artapp.engine.onMask = false; });
    // files
    await E(async () => { window.keep = await artapp.engine.pixels(480, 240, { n: 1 }); }); const plan = () => E(() => JSON.stringify(artapp.engine.layers.map(l => [l.name, l.adjust, +l.opacity.toFixed(2), !!l.clip, !!l.mask]))), was = await plan(), sum = await L.sum(p);
    await E(() => artapp.saveNow()); ({ p } = await reopen()); await p.waitForFunction(() => !!artapp.doc && artapp.app.ready()); await help(p); const F = (f, a) => p.evaluate(f, a); ok(await L.sum(p) === sum && await F(() => JSON.stringify(artapp.engine.layers.map(l => [l.name, l.adjust, +l.opacity.toFixed(2), !!l.clip, !!l.mask]))) === was, 'a killed app comes back with them the same');
    await F(async () => { window.keep = await artapp.engine.pixels(480, 240, { n: 1 }); const f = new File([await artapp.render('psd')], 'adj.psd'); await artapp.closeDoc(); await artapp.openFile(f); }); await p.waitForFunction(() => !!artapp.doc && artapp.app.ready()); const d = await diff(p); ok(d <= 2 && await F(() => JSON.stringify(artapp.engine.layers.map(l => [l.name, l.adjust, +l.opacity.toFixed(2), !!l.clip, !!l.mask]))) === was, `a PSD keeps them as adjustment layers (${d})`);
    if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS + '/adj.psd', Buffer.from(await F(async () => { const u = new Uint8Array(await (await artapp.render('psd')).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); }), 'base64'));
    await F(() => { const e = artapp.engine; e.active = e.layers.findIndex(l => l.name === 'Light'); e.compose(); }); await F(async () => { window.keep = await artapp.engine.pixels(480, 240, { n: 1 }); }); ok(await F(() => { const e = artapp.engine; e.layer.clip = true; e.compose(); return true; }), 'an adjustment can be clipped by hand'); await F(async () => { window.keep = await artapp.engine.pixels(480, 240, { n: 1 }); artapp.engine.mergeDown(); }); ok(await diff(p) <= 2 && await F(() => !artapp.engine.layers.some(l => l.name === 'Light')), 'merging a clipped one down keeps the look');
    // by hand
    await F(() => { while (artapp.engine.layer.name !== 'Blue') { artapp.engine.active--; } artapp.engine.compose(); }); await p.click('#layers'); await p.click('#panel >> text="Adjust colour"'); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/adjust-pick.png' }); await p.click('#dlg >> text="Hue and saturation"');
    const sl = p.locator('.adjust input[type=range]').first(), bx = await sl.boundingBox(), n0 = await F(() => artapp.engine.undoStack.length); await p.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2); await p.mouse.down(); for (let i = 1; i < 8; i++) await p.mouse.move(bx.x + bx.width / 2 + i * 5, bx.y + bx.height / 2); await p.mouse.up();
    ok(await F(n => artapp.engine.layer.adjust.all[0] > 20 && artapp.engine.undoStack.length === n + 1, n0), 'moving a slider is one step to undo'); await p.waitForTimeout(400); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/adjust-panel.png' });
  },
  async liquify({ p, reopen }) {
    await small(p); const E = (f, a) => p.evaluate(f, a), px = (x, y) => E(async ([x, y]) => [...await artapp.engine.pixels(1, 1, { origin: [x, y], clear: true, n: 1 })], [x, y]);
    await E(() => { const e = artapp.engine, d = new Uint8ClampedArray(480 * 240 * 4); for (let y = 0; y < 240; y++) for (let x = 0; x < 480; x++) if (x >= 200 && x < 280) d.set([200, 40, 30, 255], (y * 480 + x) * 4); else if (Math.floor(y / 20) % 2) d.set([30, 60, 160, 255], (y * 480 + x) * 4); e.putImage(e.layer, { width: 480, height: 240, data: d }); e.compose(); });
    const start = await L.sum(p), use = (tool, o = {}) => E(([tool, o]) => { Object.assign(artapp.edit.bendy, { tool, size: 120, pressure: 1, density: .4, rate: 1, back: false, ...o }); artapp.edit.show(); }, [tool, o]);
    await E(() => artapp.edit.liquify()); ok(await E(() => artapp.edit.warping) && await L.sum(p) === start, 'starting to liquify changes nothing'); await use('warp');
    await L.pen(p, line(240, 120, 300, 120, 1, 1)); ok((await px(320, 120))[0] > 150 && (await px(290, 20))[0] < 100, 'warp drags the paint along, only under the brush'); const one = await L.sum(p); if (process.env.SHOTS) await L.png(p, process.env.SHOTS + '/warp.png', { clear: false });
    const hold = (x, y, ms) => E(async ([x, y, ms]) => { const d = artapp.edit; d.down({ x, y, p: 1 }, 0, 0, { pointerType: 'pen' }); let t = 1000; for (let i = 0; i < ms / 16; i++) d.tick(t += 16); d.up(false); }, [x, y, ms]);
    for (const t of ['twirl', 'pucker', 'bloat']) { const a = await L.sum(p); await use(t); await hold(120, 120, 400); ok(await L.sum(p) !== a, t + ' works while held still'); if (process.env.SHOTS) await L.png(p, `${process.env.SHOTS}/${t}.png`); await undo(p); ok(await L.sum(p) === a, 'and undoes on its own'); }
    await use('push'); await L.pen(p, line(240, 200, 240, 40, 1, 1)); ok((await px(194, 120))[0] > 150, 'push moves paint to the left of the stroke'); await undo(p); await redo(p); await undo(p); ok(await L.sum(p) === one, 'undo and redo inside liquify');
    await use('back'); await hold(270, 120, 6000); ok((await px(320, 120))[0] < 100, 'reconstruct brings the original back'); await undo(p); await use('smooth'); await hold(270, 120, 200); ok(await L.sum(p) !== one, 'smooth evens it out'); await undo(p);
    await p.waitForTimeout(100); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + '/liquify-bar.png' }); await p.click('#ctx >> text="Done"'); ok(await L.sum(p) === one && await E(() => !artapp.engine.moving), 'Done keeps exactly what was on screen'); await undo(p); ok(await L.sum(p) === start, 'and the whole thing is one step to undo'); await redo(p); ok(await L.sum(p) === one, 'and redo');
    await E(() => artapp.edit.liquify()); await use('warp'); await L.pen(p, line(100, 60, 160, 200, 1, 1)); await p.click('#ctx >> text="Cancel"'); ok(await L.sum(p) === one, 'Cancel puts everything back');
    await E(() => { artapp.engine.setSel(new Uint8Array(480 * 240).map((_, i) => i % 480 < 240 ? 255 : 0)); return artapp.edit.liquify(); }); const right = await E(async () => [...await artapp.engine.pixels(240, 240, { origin: [240, 0], n: 1 })].reduce((a, v, i) => (a * 31 + v) >>> 0, 7)); await L.pen(p, line(210, 60, 300, 60, 1, 1)); ok(await L.sum(p) !== one && await E(async () => [...await artapp.engine.pixels(240, 240, { origin: [240, 0], n: 1 })].reduce((a, v, i) => (a * 31 + v) >>> 0, 7)) === right, 'with a selection, nothing outside it moves'); await E(() => { artapp.edit.finish(true); artapp.engine.setSel(null); });
    // wet paint, and a layer in a blended stack
    await E(() => artapp.engine.addLayer('Wet')); await wash(p, 'round', [.1, .4, .3], line(60, 120, 400, 120, .7, .7), { size: 70 }); await run(p, .3); await rest(p); const wet = await L.sum(p); await E(() => artapp.edit.liquify()); await use('warp'); await L.pen(p, line(200, 120, 200, 180, 1, 1)); await E(() => artapp.edit.finish(true)); ok(await E(() => !artapp.engine.wet?.own) && await L.sum(p) !== wet, 'wet paint is dried first'); await undo(p); ok(await L.sum(p) === wet && await E(() => !!artapp.engine.wet?.own), 'and is wet again after undo'); await redo(p);
    await E(() => { const e = artapp.engine; e.addMask(); e.onMask = false; e.setBlend(e.layer, 'overlay'); return artapp.edit.liquify(); }); await L.pen(p, line(300, 120, 340, 60, 1, 1)); const sh = await L.sum(p); await E(() => artapp.edit.finish(true)); ok(await L.sum(p) === sh, 'the same under blending and masks');
    await E(() => artapp.saveNow()); ({ p } = await reopen()); await p.waitForFunction(() => !!artapp.doc && artapp.app.ready()); ok(await L.sum(p) === sh, 'and it is saved');
  },
  async many({ p }) {
    await fresh(p); const E = (f, a) => p.evaluate(f, a), shot = async n => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
    const varied = o => E(async o => { const px = await artapp.engine.pixels(o.w, o.h, { origin: [o.x, o.y], n: 1, clear: true }); const lo = [255, 255, 255], hi = [0, 0, 0]; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 120) for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], px[i + j]); hi[j] = Math.max(hi[j], px[i + j]); } return Math.max(...hi.map((v, j) => v - lo[j])); }, o);
    await E(() => { const e = artapp.engine, d = new Uint8ClampedArray(200 * 200 * 4), C = [[210, 60, 40], [240, 190, 60], [40, 110, 170], [40, 130, 90]]; for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) d.set([...C[(x >= 100) + 2 * (y >= 100)], 255], (y * 200 + x) * 4); e.addImage('Colours', { width: 200, height: 200, data: d }, 0, 0); e.addLayer('Paint'); artapp.settings.pickMany = true; artapp.setTool('pencil'); artapp.setTool('picker'); }); await shot('picker');
    await L.pen(p, [[100, 100, .5], [100, 101, .5]]); await p.waitForFunction(() => artapp.tool === 'pencil'); ok(await E(() => !!artapp.settings.many && artapp.settings.many.length < 1100), 'the picker takes several colours where they meet');
    await E(() => { artapp.settings.snapShape = false; /* or the waiting pen snaps the line */ artapp.useBrush(artapp.find('8b')); Object.assign(artapp.find('8b'), { size: 70, grainOn: false, opacity: 1, flow: 1 }); }); await L.pen(p, line(300, 150, 900, 220, .9, .9), { keep: true });
    const jump = await E(async () => { const e = artapp.engine; artapp.input.frame(); const enc = e.dev.createCommandEncoder(); e.resolve(enc); e.dev.queue.submit([enc.finish()]); const d = artapp.doc, look = async () => { const t = e.tex(d.w, d.h, 'rgba8unorm'), enc = e.dev.createCommandEncoder(), row = Math.ceil(d.w * 4 / 256) * 256; if (e.live) e.resolve(enc); e.showPass(enc, 'file', t.v, e.uni(e.showData({ a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 }, 1, { n: 1 })), false); const b = e.dev.createBuffer({ size: row * d.h, usage: 9 }); enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [d.w, d.h]); e.dev.queue.submit([enc.finish()]); await b.mapAsync(1); return new Uint8Array(b.getMappedRange()).slice(); }; const a = await look(); artapp.input.finish(false); const b = await look(); let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return new Set(a).size < 20 ? 999 : m; }); ok(jump <= 6, `the stroke does not change when the pen lifts (${jump})`);
    ok(await varied({ x: 500, y: 130, w: 100, h: 120 }) > 90, 'one stroke has several colours'); const one = await L.sum(p); await undo(p); await redo(p); ok(await L.sum(p) === one, 'undo and redo');
    await E(() => { artapp.engine.setBlend(artapp.engine.layer, 'overlay'); }); await L.pen(p, line(300, 350, 900, 350, .9, .9)); await E(() => { artapp.engine.setBlend(artapp.engine.layer, 'normal'); }); ok(await varied({ x: 500, y: 300, w: 100, h: 100 }) > 90, 'also in a blended stack');
    await wash(p, 'flat', [0, 0, 0], [[0, 0, 0]].map(() => [-500, -500, .1])); await undo(p); const sw = await E(() => artapp.settings.recent.find(c => c.startsWith('m:'))); ok(!!sw, 'the swatch is with the recent colours');
    await E(s => { artapp.engine.addLayer('Water'); artapp.settings.many = s; Object.assign(artapp.find('wash') || artapp.app.brush(), {}); artapp.settings.water = 'round'; artapp.find('round').size = 130; artapp.setTool('water'); }, sw); await L.pen(p, line(200, 600, 850, 600, .8, .8)); await run(p, .4); await rest(p); ok(await varied({ x: 450, y: 540, w: 120, h: 120 }) > 70, 'watercolour paints with several colours too'); if (process.env.SHOTS) await L.png(p, process.env.SHOTS + '/many.png');
    // the colour panel
    await p.click('#swatch'); await shot('colour-many'); ok(await p.isVisible('.many input'), 'sliders shift all the colours together'); await p.locator('.many input').first().evaluate(i => { i.value = .5; i.dispatchEvent(new Event('input', { bubbles: true })); }); ok(await E(s => artapp.settings.many && artapp.settings.many !== s, sw), 'and make a new swatch');
    await p.locator('#wheel').click({ position: { x: 130, y: 130 } }); ok(await E(() => !artapp.settings.many) && await p.isHidden('.many'), 'the wheel goes back to one colour');
    // palettes
    await p.click('#newPalette'); await p.click('text=From this drawing'); await p.waitForSelector('.palpic'); await shot('palette'); await p.fill('#dlg input[type=text]', 'Test page'); await p.click('text=Keep palette'); await p.waitForTimeout(100); const pal = await E(() => artapp.settings.palettes[0]); console.log('   ', pal.colors.join(' ')); const hexNear = (h, c) => [1, 3, 5].every((i, j) => Math.abs(parseInt(h.slice(i, i + 2), 16) - c[j]) < 26);
    ok(pal.name === 'Test page' && pal.colors.length > 4 && [[210, 60, 40], [240, 190, 60], [40, 110, 170], [40, 130, 90]].every(c => pal.colors.some(h => hexNear(h, c))), 'a palette from the drawing has its main colours'); await shot('colour-palette');
    await p.click('.pal .sws button >> nth=1'); ok(await E(() => { const c = artapp.settings.palettes[0].colors[1]; return artapp.settings.color.every((v, i) => Math.round(v * 255) === parseInt(c.slice(1 + i * 2, 3 + i * 2), 16)); }), 'tapping one paints with it');
  },
};
(async () => {
  const s = await L.serve(), url = `http://localhost:${s.address().port}/`;
  let ctx = await L.browser(dir), p = await L.page(ctx, url, /^desk/.test(part) ? 'desk' : 'touch'), code = 0;
  const reopen = async () => { const { execSync } = require('child_process'); try { execSync(`pkill -9 -f -- --user-data-dir=${dir}`); } catch {} await new Promise(r => setTimeout(r, 500)); for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) fs.rmSync(path.join(dir, f), { force: true }); ctx = await L.browser(dir); p = await L.page(ctx, url); return { p, ctx }; };
  p.setDefaultTimeout(+process.env.WAIT || 20000);
  try { await parts[part]({ p, ctx, url, reopen }); assert.deepEqual(p.errors.filter(e => !/device (was )?(destroyed|lost)/i.test(e)), []); console.log(part, 'passed', n); } catch (e) { code = 1; console.log(part, 'FAILED', e.message, p.errors); }
  await ctx.close().catch(() => {}); s.close(); process.exit(code);
})();
