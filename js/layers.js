// Layer, group, mask, selection and transform actions. Added to the Engine; each one is a single undo step.
import { TILE } from './wet.js';
import { move as moveObj, settle } from './vector.js';

const F16 = 'rgba16float', uid = () => Math.random().toString(36).slice(2, 10);
const FULL = `@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}`;
// The part of a picture inside (or outside) a selection. "hide" writes a mask instead of paint.
const PART = FULL + `
@group(0) @binding(0) var<uniform> u:vec4f;
@group(0) @binding(1) var T:texture_2d<f32>;
@group(0) @binding(2) var S:texture_2d<f32>;
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let c=vec2i(q.xy);let s=textureLoad(S,c,0).r;let k=mix(s,1.-s,u.x);
 if(u.y>.5){return vec4f(0.,0.,0.,k);}
 if(u.z>.5){return textureLoad(T,c,0)*(1.-textureLoad(S,c,0).a);} // S is a mask
 return textureLoad(T,c,0)*k;}
`;
// The selected part moved, turned and resized over what was left behind. Sharp when enlarged, smooth when reduced.
const MOVE = FULL + `
struct Un{m:vec4f,o:vec2f,n:f32,sel:f32};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var T:texture_2d<f32>;
@group(0) @binding(2) var S:texture_2d<f32>;
fn at(c:vec2i)->vec4f{
 if(any(c<vec2i(0))||any(c>=vec2i(textureDimensions(T)))){return vec4f(0.);}
 var k=1.;if(u.sel>.5){k=textureLoad(S,c,0).r;}return textureLoad(T,c,0)*k;}
fn lin(p:vec2f)->vec4f{let q=p-.5;let i=vec2i(floor(q));let f=fract(q);
 return mix(mix(at(i),at(i+vec2i(1,0)),f.x),mix(at(i+vec2i(0,1)),at(i+vec2i(1,1)),f.x),f.y);}
fn w(t:f32)->vec4f{return vec4f(((-.5*t+1.)*t-.5)*t,(1.5*t-2.5)*t*t+1.,((-1.5*t+2.)*t+.5)*t,(.5*t-.5)*t*t);}
fn cub(p:vec2f)->vec4f{let q=p-.5;let i=vec2i(floor(q));let f=fract(q);let a=w(f.x);let b=w(f.y);var r=vec4f(0.);
 for(var y=0;y<4;y++){for(var x=0;x<4;x++){r+=at(i+vec2i(x-1,y-1))*a[x]*b[y];}}
 let al=clamp(r.a,0.,1.);return vec4f(clamp(r.rgb,vec3f(0.),vec3f(al)),al);}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 var f=vec4f(0.);let N=i32(u.n);
 if(N<=1){let p=vec2f(u.m.x*q.x+u.m.y*q.y,u.m.z*q.x+u.m.w*q.y)+u.o;f=cub(p);}
 else{for(var y=0;y<N;y++){for(var x=0;x<N;x++){let s=q.xy+(vec2f(f32(x),f32(y))+.5)/u.n-.5;f+=lin(vec2f(u.m.x*s.x+u.m.y*s.y,u.m.z*s.x+u.m.w*s.y)+u.o);}}f/=u.n*u.n;}
 var b=vec4f(0.);if(u.sel>.5){let c=vec2i(q.xy);b=textureLoad(T,c,0)*(1.-textureLoad(S,c,0).r);}
 return f+b*(1.-f.a);}
`;
// Ordinary picture bytes (not premultiplied) placed on a layer. flat: brightness becomes a mask.
const PLACE = FULL + `
@group(0) @binding(0) var<uniform> u:vec4f;
@group(0) @binding(1) var T:texture_2d<f32>;
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let c=vec2i(q.xy)-vec2i(u.xy);let inside=all(c>=vec2i(0))&&all(c<vec2i(textureDimensions(T)));
 if(u.z>.5){var v=u.w;if(inside){v=textureLoad(T,c,0).r;}return vec4f(0.,0.,0.,1.-v);}
 if(!inside){return vec4f(0.);}let t=textureLoad(T,c,0);return vec4f(t.rgb*t.a,t.a);}
`;
export function layerPipes(d) {
  const make = code => { const m = d.createShaderModule({ code }); return d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'full' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format: F16 }] } }); };
  return { part: make(PART), move: make(MOVE), place: make(PLACE) };
}
const sum = list => list.reduce((a, e) => a + (e.bytes || 0), 0);
const bundle = list => list.length > 1 ? { kind: 'group', list, bytes: sum(list) } : list[0];

export const LayerActions = {
  /* ---------- the tree ---------- */
  // Layers are kept bottom to top. A group sits just above everything inside it.
  byId(id) { return this.layers.find(l => l.id === id); },
  children(g) { const p = g?.id || null; return this.layers.filter(l => (l.parent || null) === p); },
  inside(l, g) { for (let p = l?.parent; p; p = this.byId(p)?.parent) if (p === g.id) return true; return false; },
  family(l) { return l.group ? this.layers.filter(x => x === l || this.inside(x, l)) : [l]; },
  depth(l) { let n = 0; for (let p = l.parent; p; p = this.byId(p)?.parent) n++; return n; },
  shown(l) { for (let x = l; x; x = this.byId(x.parent)) if (!x.visible || !(x.opacity > 0)) return false; return true; },
  get plain() { return this.layers.every(l => !l.bare && !l.mask && !l.clip && (l.blend === 'normal' || l.blend === 'multiply')); },
  textures() { return this.layers.reduce((n, l) => n + (l.bare ? 0 : 1) + (l.high ? 0.5 : 0) + (l.mask ? 1 : 0), 0); },
  room(n = 1) { return this.textures() + n <= this.limit; },
  makeMask(id = uid()) { return { id: 'm' + id.replace(/^m/, ''), isMask: true, tex: this.tex(this.w, this.h, F16), used: new Set(), dirty: new Set() }; },
  everyTile() { const s = []; for (let y = 0; y * TILE < this.h; y++) for (let x = 0; x * TILE < this.w; x++) s.push(x + ',' + y); return s; },

  // Any change to the order or nesting, undone by putting the old arrangement back.
  arrange(fn, held) {
    const shot = () => ({ list: [...this.layers], up: new Map(this.layers.map(l => [l, [l.parent, l.clip]])), active: this.active });
    const put = s => { for (const l of s.list) if (!this.layers.includes(l)) for (const x of [l, l.mask]) if (x) for (const t of x.used) x.dirty.add(t); this.layers = [...s.list]; for (const [l, [p, c]] of s.up) { l.parent = p; l.clip = c; } this.active = s.active; this.onMask = false; };
    const a = shot(); fn(); const b = shot();
    return { kind: 'op', redo: () => put(b), undo: () => put(a), held, bytes: 0 };
  },
  insert(l, above) { // directly over another layer, in the same group
    l.parent = above?.parent || null;
    this.layers.splice(above ? this.layers.indexOf(above) + 1 : this.layers.length, 0, l);
    this.active = this.layers.indexOf(l);
    for (const x of [l, l.mask]) if (x) for (const t of x.used) x.dirty.add(t);
  },
  addLayer(name) {
    if (!this.room()) return false;
    const l = this.makeLayer({ name }), at = this.layer;
    this.finish(this.arrange(() => { if (at?.group && at.open) { l.parent = at.id; this.layers.splice(this.layers.indexOf(at), 0, l); this.active = this.layers.indexOf(l); } else this.insert(l, at); if (at?.clip && !at.group) l.clip = true; }, [l]));
    return true;
  },
  addAdjust(kind, name, clip) { // over the current layer. clip: change only that layer
    const l = this.makeLayer({ name, adjust: { kind } }); let at = this.layer;
    const kin = this.children(at.parent ? this.byId(at.parent) : null);
    if (!clip) for (let i = kin.indexOf(at) + 1; kin[i]?.clip; i++) at = kin[i]; // over anything clipped to it, which would lose its place otherwise
    this.finish(this.arrange(() => { this.insert(l, at); l.clip = !!clip; }, [l])); if (clip && !this.canClip(l)) l.clip = false;
    return l;
  },
  tryAdjust(l, to) { l.adjust = to; const c = this.comp(); if (!c.rest) c.refresh(); c.whole = true; this.dirty = true; }, // while a slider moves
  setAdjust(l, from, to) { l.adjust = from; if (JSON.stringify(from) !== JSON.stringify(to)) this.setProp(l, 'adjust', to); else this.compose(); },
  removal(l) {
    const all = this.family(l), i = this.layers.indexOf(all[0]);
    const e = this.arrange(() => {
      const kin = this.children(l.parent ? this.byId(l.parent) : null), k = kin.indexOf(l), next = kin[k - 1] || kin[k + 1] || this.byId(l.parent);
      this.layers = this.layers.filter(x => !all.includes(x));
      this.active = Math.max(0, next ? this.layers.indexOf(next) : Math.min(i, this.layers.length - 1));
    }, all);
    e.bytes = all.reduce((a, x) => a + ((x.bare ? 0 : 1) + (x.mask ? 1 : 0)) * this.w * this.h * 8, 0);
    return e;
  },
  canDelete() { const f = this.family(this.layer); return this.layers.some(l => !l.bare && !f.includes(l)); },
  deleteLayer() { if (!this.canDelete()) return false; const l = this.layer; this.finishDry(this.family(l), () => this.removal(l)); return true; },
  copyOf(s) {
    const l = this.makeLayer({ ...s, id: undefined, mask: null, name: s.name }), enc = this.dev.createCommandEncoder();
    if (!s.bare) { enc.copyTextureToTexture({ texture: this.look(s) }, { texture: l.tex }, [this.w, this.h]); l.used = new Set([...s.used, ...(this.isWet(s) ? this.wet.used : [])]); }
    if (s.high && s.raised.size) { enc.copyTextureToTexture({ texture: s.high }, { texture: this.raise(l) }, [this.w, this.h]); l.raised = new Set(s.raised); }
    if (s.mask) { l.mask = this.makeMask(); enc.copyTextureToTexture({ texture: s.mask.tex }, { texture: l.mask.tex }, [this.w, this.h]); l.mask.used = new Set(s.mask.used); }
    this.dev.queue.submit([enc.finish()]);
    return l;
  },
  duplicateLayer() {
    const s = this.layer, all = this.family(s);
    if (!this.room(all.reduce((n, l) => n + (l.bare ? 0 : 1) + (l.mask ? 1 : 0), 0))) return false;
    const map = new Map(all.map(l => [l.id, this.copyOf(l)])), made = [...map.values()];
    const top = map.get(s.id); top.name = s.name + ' copy';
    this.finish(this.arrange(() => {
      for (const l of all) { const c = map.get(l.id); c.parent = l === s ? s.parent : map.get(l.parent).id; for (const x of [c, c.mask]) if (x) for (const t of x.used) x.dirty.add(t); }
      this.layers.splice(this.layers.indexOf(s) + 1, 0, ...made); this.active = this.layers.indexOf(top);
    }, made));
    return true;
  },
  // Moves l (and anything inside it) into a group, or to the top level, just under "over" (or on top if there is none).
  relocate(l, parent, over) {
    if (over === l || (parent && (parent === l || this.inside(parent, l)))) return;
    const all = this.family(l);
    const list = this.layers.filter(x => !all.includes(x));
    let i;
    if (over) i = list.indexOf(over.group ? this.family(over).find(x => list.includes(x)) : over); else i = parent ? list.indexOf(parent) : list.length;
    const next = [...list.slice(0, i), ...all, ...list.slice(i)];
    if ((l.parent || null) === (parent?.id || null) && next.every((x, k) => x === this.layers[k])) return;
    this.finish(this.arrange(() => { l.parent = parent?.id || null; this.layers = next; this.active = next.indexOf(l); }));
  },
  // One step up or down as the list shows it: past a neighbour, into an open group, or out of one.
  steps(by) {
    const l = this.layer, up = l.parent ? this.byId(l.parent) : null, kin = this.children(up), i = kin.indexOf(l), n = kin[i + by];
    if (n?.group && n.open) return () => this.relocate(l, n, by > 0 ? this.children(n)[0] : null);
    if (n) return () => this.relocate(l, up, by > 0 ? kin[i + 2] || null : n);
    if (!up) return null;
    const out = up.parent ? this.byId(up.parent) : null, kin2 = this.children(out);
    return () => this.relocate(l, out, by > 0 ? kin2[kin2.indexOf(up) + 1] || null : up);
  },
  moveLayer(by) { this.steps(by)?.(); },
  groupLayer() {
    const l = this.layer, g = this.makeLayer({ group: true, name: 'Group ' + (1 + this.layers.filter(x => x.group).length), blend: 'pass through' });
    this.finish(this.arrange(() => { const i = this.layers.indexOf(l); g.parent = l.parent || null; g.clip = l.clip; l.clip = false; l.parent = g.id; this.layers.splice(i + 1, 0, g); this.active = i + 1; }, [g]));
  },
  ungroup() {
    const g = this.layer;
    if (!g?.group) return;
    this.finish(this.arrange(() => { const k = this.children(g); for (const l of k) l.parent = g.parent || null; const i = this.layers.indexOf(g); this.layers.splice(i, 1); this.active = Math.max(0, i - 1); }, [g]));
  },
  setProp(l, key, to) { const from = l[key]; if (from === to) return; this.finish(this.act(() => { l[key] = to; }, () => { l[key] = from; })); },
  setClip(l, on) { this.setProp(l, 'clip', on); },
  canClip(l) { const kin = this.children(l.parent ? this.byId(l.parent) : null); let i = kin.indexOf(l) - 1; while (i > 0 && kin[i].clip) i--; return i >= 0 && !kin[i].adjust; },
  blendTo(l, v) { l.blend = v; if (this.isWet(l)) { this.wet.rest(); this.wet.show(); } },
  setBlend(l, to) { const from = l.blend; if (from !== to) this.finish(this.act(() => this.blendTo(l, to), () => this.blendTo(l, from))); },
  setOpacity(l, from, to) { this.finish(this.act(() => { l.opacity = to; }, () => { l.opacity = from; })); },
  finishDry(layers, make) { const d = layers.some(l => this.isWet(l)) ? [this.dryNow()] : []; this.finish(bundle([...d, make()])); },

  // Redraws part of a layer with one program, as an undo step.
  redraw(l, tiles, pipe, res) {
    const paint = l.vec && this.flat(l), e = this.snapshot(l, tiles), t = this.tex(this.w, this.h, F16), enc = this.dev.createCommandEncoder(), p = this.pass(enc, t.v, 'clear');
    p.setPipeline(this.pipe[pipe]); p.setBindGroup(0, this.bind(pipe, res)); p.draw(3); p.end();
    enc.copyTextureToTexture({ texture: t }, { texture: l.tex }, [this.w, this.h]);
    this.dev.queue.submit([enc.finish()]); t.destroy(); this.settle(l, tiles);
    for (const k of tiles) { l.used.add(k); l.dirty.add(k); }
    return paint ? bundle([paint, e]) : e;
  },
  clearLayer() { // the whole layer or mask, or just what is selected
    const l = this.onMask ? this.layer.mask : this.layer;
    if (l.bare || !(l.isMask ? l.used.size : this.marked(l))) return false;
    if (l.vec) { this.clearVec(l); return true; }
    this.finishDry([l], () => this.redraw(l, [...l.used], 'part', [this.uni([1, 0, 0, 0]), l.tex.v, this.sel ? this.sel.tex.v : this.white.v]));
    return true;
  },
  mergeDown() {
    const up = this.layer;
    if (up.group) return this.mergeGroup();
    const kin = this.children(up.parent ? this.byId(up.parent) : null), lo = kin[kin.indexOf(up) - 1];
    if (!lo || lo.bare) return false;
    const pure = l => l.vec && !l.mask && l.blend === 'normal' && !l.clip && l.visible && l.opacity === 1;
    if (pure(up) && pure(lo)) { const all = [...lo.vec, ...up.vec]; this.finish(bundle([this.removal(up), this.vecStep(lo, all)])); this.active = this.layers.indexOf(lo); this.compose(); return true; } // still objects
    const list = [...(this.isWet(up) || this.isWet(lo) ? [this.dryNow()] : []), ...(lo.vec ? [this.flat(lo)] : [])], tiles = [...new Set([...up.used, ...lo.used])];
    const simple = [up, lo].every(l => !l.mask && !l.adjust && (l.blend === 'normal' || l.blend === 'multiply') && !l.clip);
    if (tiles.length) {
      list.push(this.snapshot(lo, tiles)); this.settle(lo, tiles);
      const mk = () => this.tex(this.w, this.h, F16), t = mk(), vis = [lo, up].filter(l => l.visible);
      if (simple) { // the lower layer's own opacity is baked in, so the picture looks the same afterwards
        const mul = vis.some(l => l.blend === 'multiply'), T = mul && mk(), out = mul ? mk() : t, enc = this.dev.createCommandEncoder();
        this.flatten(enc, vis, t, T);
        if (mul) { const p = this.pass(enc, out.v, 'clear'); p.setPipeline(this.pipe.join); p.setBindGroup(0, this.bind('join', [t.v, T.v, this.uni(lo.blend === 'normal' ? [...this.paper.color, 1] : [1, 1, 1, 1])])); p.draw(3); p.end(); }
        enc.copyTextureToTexture({ texture: out }, { texture: lo.tex }, [this.w, this.h]); this.dev.queue.submit([enc.finish()]);
        for (const x of new Set([T, out])) if (x && x !== t) x.destroy();
      } else {
        const both = up.clip === lo.clip, view = [{ ...lo, blend: 'normal', clip: false }, { ...up, clip: both ? false : up.clip }].filter(l => l.visible);
        this.comp().render(t, view, { paper: false, still: true });
        const enc = this.dev.createCommandEncoder(); enc.copyTextureToTexture({ texture: t }, { texture: lo.tex }, [this.w, this.h]); this.dev.queue.submit([enc.finish()]);
      }
      t.destroy();
      for (const k of tiles) { lo.used.add(k); lo.dirty.add(k); }
    }
    const was = [lo.opacity, lo.visible, lo.mask], show = lo.visible || up.visible, held = lo.mask ? [lo.mask] : undefined;
    list.push({ ...this.act(() => { lo.opacity = 1; lo.visible = show; lo.mask = null; }, () => { [lo.opacity, lo.visible, lo.mask] = was; }), held });
    list.push(this.removal(up));
    this.active = this.layers.indexOf(lo);
    this.finish(bundle(list));
    return true;
  },
  mergeGroup() {
    const g = this.layer, all = this.family(g);
    if (!g.group) return false;
    const list = all.some(l => this.isWet(l)) ? [this.dryNow()] : [];
    const l = this.makeLayer({ name: g.name, visible: g.visible, blend: g.blend === 'pass through' ? 'normal' : g.blend, opacity: g.opacity, offFilm: g.offFilm });
    l.parent = g.parent; l.clip = g.clip;
    this.comp().render(l.tex, this.children(g), { paper: false, still: true });
    l.used = new Set(all.flatMap(x => [...x.used]));
    if (g.mask) { const t = this.tex(this.w, this.h, F16), enc = this.dev.createCommandEncoder(), p = this.pass(enc, t.v, 'clear'); p.setPipeline(this.pipe.part); p.setBindGroup(0, this.bind('part', [this.uni([0, 0, 1, 0]), l.tex.v, g.mask.tex.v])); p.draw(3); p.end(); enc.copyTextureToTexture({ texture: t }, { texture: l.tex }, [this.w, this.h]); this.dev.queue.submit([enc.finish()]); t.destroy(); }
    const e = this.arrange(() => { const i = this.layers.indexOf(g); this.layers.splice(i + 1, 0, l); this.layers = this.layers.filter(x => !all.includes(x)); this.active = this.layers.indexOf(l); for (const t of l.used) l.dirty.add(t); }, [l, ...all]);
    e.bytes = all.length * this.w * this.h * 8;
    this.finish(bundle([...list, e]));
    return true;
  },

  /* ---------- masks ---------- */
  setMask(l, to, held) { const from = l.mask; return { ...this.act(() => { l.mask = to; if (to) for (const t of to.used) to.dirty.add(t); if (!to) this.onMask = false; }, () => { l.mask = from; if (from) for (const t of from.used) from.dirty.add(t); if (!from) this.onMask = false; }), held }; },
  addMask() { // hides everything outside the selection, or nothing if there is none
    const l = this.layer;
    if (l.mask) return true;
    if (!this.room()) return false;
    const m = this.makeMask();
    if (this.sel) { const enc = this.dev.createCommandEncoder(), p = this.pass(enc, m.tex.v, 'clear'); p.setPipeline(this.pipe.part); p.setBindGroup(0, this.bind('part', [this.uni([1, 1, 0, 0]), this.blank.v, this.sel.tex.v])); p.draw(3); p.end(); this.dev.queue.submit([enc.finish()]); m.used = new Set(this.everyTile()); }
    const list = [this.setMask(l, m, [m])];
    if (this.sel) list.push(this.selStep(null));
    this.finish(bundle(list));
    this.onMask = true;
    return true;
  },
  removeMask() { const l = this.layer; if (l.mask) this.finish(this.setMask(l, null, [l.mask])); },
  applyMask() { // erases what the mask hides, then takes the mask away
    const l = this.layer;
    if (!l.mask || l.bare) return;
    const m = l.mask;
    this.finishDry([l], () => bundle([...(l.used.size ? [this.redraw(l, [...l.used], 'part', [this.uni([0, 0, 1, 0]), l.tex.v, m.tex.v])] : []), this.setMask(l, null, [m])]));
  },

  /* ---------- selection ---------- */
  // data: one byte a pixel, 255 where selected.
  useSel(data) {
    if (this.wet?.own) this.wet.rest(); // wet paint must not run through a boundary that has just moved
    this.sel?.tex.destroy(); this.sel = null;
    if (data) {
      const tex = this.dev.createTexture({ size: [this.w, this.h], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      tex.v = tex.createView(); this.dev.queue.writeTexture({ texture: tex }, data, { bytesPerRow: this.w }, [this.w, this.h]);
      this.sel = { data, tex };
    }
    this.dirty = true;
  },
  selStep(data) { const was = this.sel?.data || null, e = this.act(() => this.useSel(data), () => this.useSel(was)); e.bytes = (was?.length || 0) + (data?.length || 0); return e; },
  setSel(data) { if (data && !data.some(v => v)) data = null; if (!data && !this.sel) return; this.record(this.selStep(data)); this.onchange(); },
  async layerSel() { const l = this.layer, a = await this.pixels(this.w, this.h, { only: l, clear: true, n: 1 }), d = new Uint8Array(this.w * this.h); for (let i = 0; i < d.length; i++) d[i] = a[i * 4 + 3]; return d; },
  copySelected() { // the selected part of this layer, on a new layer above it
    const s = this.layer;
    if (s.bare || !this.sel) return false;
    if (!this.room()) return false;
    const l = this.makeLayer({ name: s.name + ' part', blend: s.blend, opacity: s.opacity, offFilm: s.offFilm }), enc = this.dev.createCommandEncoder(), p = this.pass(enc, l.tex.v, 'clear');
    p.setPipeline(this.pipe.part); p.setBindGroup(0, this.bind('part', [this.uni([0, 0, 0, 0]), this.look(s).v, this.sel.tex.v])); p.draw(3); p.end(); this.dev.queue.submit([enc.finish()]);
    l.used = new Set([...s.used, ...(this.isWet(s) ? this.wet.used : [])]);
    this.finish(bundle([this.arrange(() => this.insert(l, s), [l]), this.selStep(null)]));
    return true;
  },

  /* ---------- fill ---------- */
  fill(data, color, at) { // paints the area in data, one byte a pixel
    const l = this.layer;
    if (l.vec && !this.onMask) { this.fillVec(l, data, color, at); return true; }
    if (l.bare && !(this.onMask && l.mask)) return false;
    const t = this.dev.createTexture({ size: [this.w, this.h], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.dev.queue.writeTexture({ texture: t }, data, { bytesPerRow: this.w }, [this.w, this.h]);
    const tiles = new Set();
    for (let y = 0; y < this.h; y++) { const ty = Math.floor(y / TILE); for (let x = 0; x < this.w; x++) if (data[y * this.w + x]) { tiles.add(Math.floor(x / TILE) + ',' + ty); x |= TILE - 1; } }
    if (this.onMask && l.mask) { this.finish(this.stampOn(l.mask, [...tiles], 'erase', [0, 0, 0, 1], t)); }
    else this.finishDry([l], () => this.stampOn(l, [...tiles], l.lock ? 'inside' : 'paint', [...color, 1], t));
    t.destroy();
    return true;
  },
  stampOn(l, tiles, pipe, color, tone) {
    if (pipe === 'inside') tiles = tiles.filter(t => l.used.has(t));
    if (!tiles.length) return this.act(() => {}, () => {});
    const e = this.snapshot(l, tiles), enc = this.dev.createCommandEncoder(), p = this.pass(enc, l.tex.v);
    p.setPipeline(this.pipe[pipe]); p.setBindGroup(0, this.bind(pipe, [this.uni(color), tone.createView()])); p.draw(3); p.end();
    this.dev.queue.submit([enc.finish()]); this.settle(l, tiles);
    for (const t of tiles) { l.used.add(t); l.dirty.add(t); }
    return e;
  },

  /* ---------- move, turn and resize ---------- */
  // m: {a,b,c,d,x,y} takes a point of the original to where it should go.
  async beginMove() {
    const l = this.layer, all = this.family(l).filter(x => !x.bare), parts = this.sel && !l.group ? [this.onMask && l.mask ? l.mask : l] : [...all, ...this.family(l).map(x => x.mask).filter(Boolean)];
    if (parts.length * this.w * this.h * 8 > 400e6) throw new Error('This group is too big to move in one go.');
    if (this.live) this.cancel();
    const pre = all.some(x => this.isWet(x)) ? [this.dryNow()] : [];
    if (pre.length) this.compose();
    const box = this.sel ? this.boundsOf(this.sel.data) : await this.contentBox(all.length ? all : parts);
    if (!box) { for (const e of pre) this.record(e); return null; }
    const mv = this.moving = { pre, sel: this.sel, box, m: null, parts: parts.map(x => { const orig = this.tex(this.w, this.h, F16), enc = this.dev.createCommandEncoder(); enc.copyTextureToTexture({ texture: x.tex }, { texture: orig }, [this.w, this.h]); this.dev.queue.submit([enc.finish()]); return { l: x, orig, used: new Set(x.used) }; }) };
    return mv.box;
  },
  boundsOf(d) { let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (d[y * this.w + x] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1]; },
  async contentBox(list) {
    let b = null;
    for (const l of list) {
      if (!this.marked(l)) continue;
      const k = 0.25, w = Math.ceil(this.w * k), h = Math.ceil(this.h * k), px = await this.pixels(w, h, { k, only: l, clear: true });
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 3) { const q = [x / k, y / k, (x + 1) / k, (y + 1) / k]; b = b ? [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])] : q; }
    }
    return b && [b[0], b[1], Math.min(this.w, b[2]), Math.min(this.h, b[3])];
  },
  move(m) {
    const mv = this.moving, det = m.a * m.d - m.b * m.c;
    if (!mv || Math.abs(det) < 1e-6) return;
    mv.m = m;
    const inv = { a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det }, x = -(inv.a * m.x + inv.b * m.y), y = -(inv.c * m.x + inv.d * m.y);
    const shrink = Math.max(Math.hypot(inv.a, inv.c), Math.hypot(inv.b, inv.d)), n = shrink > 1.3 ? Math.min(6, Math.ceil(shrink)) : 1;
    const enc = this.dev.createCommandEncoder(), u = this.uni([inv.a, inv.b, inv.c, inv.d, x, y, n, mv.sel ? 1 : 0]);
    for (const { l, orig } of mv.parts) { const p = this.pass(enc, l.tex.v, 'clear'); p.setPipeline(this.pipe.move); p.setBindGroup(0, this.bind('move', [u, orig.v, mv.sel ? mv.sel.tex.v : this.blank1.v])); p.draw(3); p.end(); }
    this.dev.queue.submit([enc.finish()]);
    for (const { l } of mv.parts) if (!l.used.size) l.used.add('0,0');
    if (mv.parts.length > 1) this.compose(); else { this.composer && (this.composer.whole = true); this.dirty = true; }
  },
  endMove(keep) {
    const mv = this.moving;
    if (!mv) return;
    if (mv.warp) return this.endWarp(keep);
    this.moving = null; const all = mv.parts;
    const back = () => { const enc = this.dev.createCommandEncoder(); for (const { l, orig, used } of mv.parts) { enc.copyTextureToTexture({ texture: orig }, { texture: l.tex }, [this.w, this.h]); l.used = new Set(used); } this.dev.queue.submit([enc.finish()]); };
    back();
    const m = mv.m, still = !m || (Math.abs(m.a - 1) + Math.abs(m.d - 1) + Math.abs(m.b) + Math.abs(m.c) < 1e-5 && Math.hypot(m.x, m.y) < 1e-3);
    if (!keep || still) { for (const e of [...mv.pre].reverse()) this.drop(this.step(e, -1)); }
    else {
      const list = [...mv.pre], every = this.everyTile(), [x0, y0, x1, y1] = mv.box, near = new Set(), P = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m.a * x + m.b * y + m.x, m.c * x + m.d * y + m.y]);
      const X = P.map(p => p[0]), Y = P.map(p => p[1]), a = [Math.min(...X) - 8, Math.min(...Y) - 8, Math.max(...X) + 8, Math.max(...Y) + 8];
      for (const t of every) { const [x, y, w, h] = this.rect(t); if (x < a[2] && y < a[3] && x + w > a[0] && y + h > a[1]) near.add(t); }
      const vecs = mv.sel ? [] : mv.parts.filter(p => p.l.vec), on = this.active; for (const { l } of vecs) list.push(this.vecStep(l, l.vec.map(i => settle(moveObj(i, m))))); this.active = on; if (vecs.length) mv.parts = mv.parts.filter(p => !vecs.includes(p));
      for (const { l } of mv.parts) if (l.vec) list.push(this.flat(l));
      const at = list.length; for (const { l, used } of mv.parts) list.push(this.snapshot(l, l.isMask ? every : [...new Set([...used, ...near])]));
      for (const { l } of mv.parts) if (l.high) this.settle(l, [...l.raised]);
      this.moving = mv; this.move(m); this.moving = null;
      mv.parts.forEach(({ l }, i) => { l.used = new Set(list[at + i].tiles); for (const t of l.used) l.dirty.add(t); });
      if (mv.sel) list.push(this.selStep(null));
      this.record(bundle(list)); this.onchange();
    }
    for (const { orig } of all) orig.destroy();
    this.compose();
  },

  /* ---------- pictures from files ---------- */
  putImage(l, img, x = 0, y = 0, outside = 1) { // img: {width, height, data}; for a mask, outside is its value beyond the picture
    const t = this.dev.createTexture({ size: [img.width, img.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.dev.queue.writeTexture({ texture: t }, img.data, { bytesPerRow: img.width * 4 }, [img.width, img.height]);
    const enc = this.dev.createCommandEncoder(), p = this.pass(enc, l.tex.v, 'clear');
    p.setPipeline(this.pipe.place); p.setBindGroup(0, this.bind('place', [this.uni([x, y, l.isMask ? 1 : 0, outside]), t.createView()])); p.draw(3); p.end();
    this.dev.queue.submit([enc.finish()]); t.destroy();
    for (const k of this.everyTile()) { const [a, b, w, h] = this.rect(k); if ((l.isMask && outside < 1) || (a < x + img.width && b < y + img.height && a + w > x && b + h > y)) { l.used.add(k); l.dirty.add(k); } }
  },
  addImage(name, img, x, y) {
    if (!this.room()) return false;
    const l = this.makeLayer({ name }), at = this.layer;
    this.putImage(l, img, x, y);
    this.finish(this.arrange(() => this.insert(l, at), [l]));
    return true;
  },
};
