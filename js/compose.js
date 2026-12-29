// Puts together drawings that use groups, masks, clipping or the wider blend modes.
// Work is done in small blocks, so extra layers cost time but hardly any memory, and only
// the parts of the picture that changed are done again. Plain stacks use the shorter route in engine.js.
import { TILE } from './wet.js';
import { MODES } from './modes.js';
import { INKED } from './many.js';
import { ADJUST, numbers, idle } from './adjust.js';

const BLOCK = 1024, PER = BLOCK / TILE;

const HEAD = `
struct Un{org:vec2f,op:f32,mode:f32,flags:f32,live:f32,maskLive:f32,pad:f32,color:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
`;
const BLEND = HEAD + INKED + `
@group(0) @binding(1) var Back:texture_2d<f32>;
@group(0) @binding(2) var Src:texture_2d<f32>;
@group(0) @binding(3) var Mask:texture_2d<f32>;
@group(0) @binding(4) var Tone:texture_2d<f32>;
@group(0) @binding(5) var Ink:texture_2d<f32>;
fn has(b:u32)->bool{return (u32(u.flags)&b)!=0u;}
fn lum(c:vec3f)->f32{return dot(c,vec3f(.3,.59,.11));}
fn fitc(c:vec3f)->vec3f{let l=lum(c);let n=min(c.r,min(c.g,c.b));let x=max(c.r,max(c.g,c.b));var r=c;
 if(n<0.){r=l+(r-l)*l/max(l-n,1e-6);}if(x>1.){r=l+(r-l)*(1.-l)/max(x-l,1e-6);}return r;}
fn setl(c:vec3f,l:f32)->vec3f{return fitc(c+l-lum(c));}
fn sat(c:vec3f)->f32{return max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b));}
fn sets(c:vec3f,s:f32)->vec3f{let n=min(c.r,min(c.g,c.b));let d=sat(c);if(d<1e-5){return vec3f(0.);}return (c-n)*s/d;}
fn burn(b:f32,s:f32)->f32{if(b>=1.){return 1.;}if(s<=0.){return 0.;}return 1.-min(1.,(1.-b)/s);}
fn dodge(b:f32,s:f32)->f32{if(b<=0.){return 0.;}if(s>=1.){return 1.;}return min(1.,b/(1.-s));}
fn hard(b:f32,s:f32)->f32{if(s<=.5){return 2.*b*s;}return 1.-2.*(1.-b)*(1.-s);}
fn one(m:i32,b:f32,s:f32)->f32{
 switch(m){
  case 1:{return min(b,s);} case 2:{return b*s;} case 3:{return burn(b,s);} case 4:{return max(0.,b+s-1.);}
  case 6:{return max(b,s);} case 7:{return b+s-b*s;} case 8:{return dodge(b,s);} case 9:{return min(1.,b+s);}
  case 11:{return hard(s,b);}
  case 12:{if(s<=.5){return b-(1.-2.*s)*b*(1.-b);}return b+(2.*s-1.)*(sqrt(b)-b);}
  case 13:{return hard(b,s);}
  case 14:{if(s<=.5){return burn(b,2.*s);}return dodge(b,2.*s-1.);}
  case 15:{return clamp(b+2.*s-1.,0.,1.);}
  case 16:{if(s<=.5){return min(b,2.*s);}return max(b,2.*s-1.);}
  case 17:{return step(.99999,b+s);}
  case 18:{return abs(b-s);} case 19:{return b+s-2.*b*s;} case 20:{return max(0.,b-s);}
  case 21:{if(b<=0.){return 0.;}if(s<=0.){return 1.;}return min(1.,b/s);}
  default:{return s;}}}
fn B(m:i32,b:vec3f,s:vec3f)->vec3f{
 switch(m){
  case 0:{return s;}
  case 5:{return select(b,s,lum(s)<lum(b));} case 10:{return select(b,s,lum(s)>lum(b));}
  case 22:{return setl(sets(s,sat(b)),lum(b));} case 23:{return setl(sets(b,sat(s)),lum(b));}
  case 24:{return setl(s,lum(b));} case 25:{return setl(b,lum(s));}
  default:{return vec3f(one(m,b.r,s.r),one(m,b.g,s.g),one(m,b.b,s.b));}}}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let here=vec2i(q.xy);let doc=here+vec2i(u.org);
 let b=textureLoad(Back,here,0);
 var s=textureLoad(Src,select(here,doc,has(1u)),0);
 var c=0.;if(u.live>0.||u.maskLive>0.){c=clamp(textureLoad(Tone,doc,0).r,0.,1.)*u.color.a;}
 var col=u.color.rgb;if(has(16u)){col=inked(Ink,vec2f(doc)+.5);}
 if(u.live==1.){s=vec4f(col*c,c)+s*(1.-c);}
 else if(u.live==2.){s*=1.-c;}
 else if(u.live==3.){s=vec4f(col*c*s.a+s.rgb*(1.-c),s.a);}
 var k=u.op;
 if(has(2u)){var h=textureLoad(Mask,doc,0).a;if(u.maskLive==1.){h=c+h*(1.-c);}else if(u.maskLive==2.){h*=1.-c;}k*=1.-h;}
 if(has(8u)){return mix(b,s,k);}                 // a see-through group that is faded or masked
 s*=k;
 if(u.mode==0.){if(has(4u)){return vec4f(s.rgb*b.a+b.rgb*(1.-s.a),b.a);}return s+b*(1.-s.a);}
 let cb=clamp(b.rgb/max(b.a,1e-5),vec3f(0.),vec3f(1.));let cs=clamp(s.rgb/max(s.a,1e-5),vec3f(0.),vec3f(1.));
 let m=B(i32(u.mode),cb,cs)*s.a*b.a;
 if(has(4u)){return vec4f(m+b.rgb*(1.-s.a),b.a);}  // clipped to what is below
 return vec4f(m+s.rgb*(1.-b.a)+b.rgb*(1.-s.a),s.a+b.a-s.a*b.a);}
`;
const SHEET = HEAD + `
@group(0) @binding(1) var P:texture_2d<f32>;
@group(0) @binding(2) var rep:sampler;
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let pp=(q.xy+u.org)/(1024.*u.mode);let e=1.2/1024.;
 let g=textureSampleLevel(P,rep,pp+vec2f(e,e),0.).r-textureSampleLevel(P,rep,pp-vec2f(e,e),0.).r;
 return vec4f(u.color.rgb*(1.+g*.035*u.op),1.);}
`;

export function composePipes(d) {
  const make = code => { const m = d.createShaderModule({ code }); return d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'full' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] } }); };
  return { blend: make(BLEND), sheet: make(SHEET), adjust: make(ADJUST) };
}

const packed = new WeakMap(); // the settings of each adjustment, as the graphics chip has them
// Pairs each layer with the ones clipped to it, bottom to top. An adjustment has no shape of its own, so nothing can be clipped to one.
function runs(items) {
  const out = [];
  for (const l of items) if (l.clip && out.length && !out.at(-1).base.adjust) out.at(-1).clips.push(l); else out.push({ base: l, clips: [] });
  return out;
}

export class Composer {
  constructor(e) { this.e = e; this.pool = []; this.all = new Set(); this.out = null; this.base = null; this.stale = new Set(); this.whole = true; }
  destroy() { for (const t of this.all) t.destroy(); this.out?.destroy(); this.base?.destroy(); this.all.clear(); this.pool = []; this.out = this.base = null; }
  get() { let t = this.pool.pop(); if (!t) { t = this.e.tex(BLOCK, BLOCK, 'rgba16float'); this.all.add(t); } t.holds = 1; return t; }
  free(t) { if (t && --t.holds === 0) this.pool.push(t); }
  touch(tiles) { for (const t of tiles) this.stale.add(t); }

  uni(o) { // small slots in one buffer; each block is submitted before its slots are used again
    const U = GPUBufferUsage, at = this.slot++ % 1024 * 256;
    this.ring = this.ring || this.e.dev.createBuffer({ size: 1024 * 256, usage: U.UNIFORM | U.COPY_DST });
    this.e.dev.queue.writeBuffer(this.ring, at, new Float32Array([this.org[0], this.org[1], o.op ?? 1, o.mode ?? 0, o.flags ?? 0, o.live ?? 0, o.maskLive ?? 0, 0, ...(o.color || [0, 0, 0, 0])]));
    return { buffer: this.ring, offset: at, size: 48 };
  }
  draw(pipe, res) {
    const t = this.get(), p = this.e.pass(this.enc, t.v, 'clear');
    p.setPipeline(this.e.pipe[pipe]); p.setBindGroup(0, this.e.bind(pipe, res)); p.setScissorRect(...this.cut); p.draw(3); p.end();
    return t;
  }
  empty() { const t = this.get(); this.e.pass(this.enc, t.v, 'clear').end(); return t; }
  // Lays one source over cur and gives back the result.
  lay(cur, src, l, o = {}) {
    const e = this.e, s = this.still ? null : e.live && !e.live.wet ? e.live : null, isLive = s && src === null && s.target === l, onMask = s && o.mask && s.target === l.mask, z = e.blank.v;
    const t = this.draw('blend', [this.uni({ op: o.op ?? 1, mode: Math.max(0, MODES.indexOf(o.blend || 'normal')), flags: (src ? 0 : 1) + (o.mask ? 2 : 0) + (o.atop ? 4 : 0) + (o.fade ? 8 : 0) + (isLive && s.ink ? 16 : 0), live: isLive ? s.mode : 0, maskLive: onMask ? s.mode : 0, color: s?.color }),
      cur.v, src ? src.v : e.look(l).v, o.mask ? l.mask.tex.v : z, s ? e.tone.v : e.blank1.v, isLive && s.ink ? s.ink.out.v : z]);
    this.free(cur);
    return t;
  }
  // cur with its colours changed, faded and masked as the adjustment layer asks.
  change(cur, l) {
    let u = packed.get(l.adjust);
    if (!u || u.e !== this.e) packed.set(l.adjust, u = { e: this.e, b: this.e.uni([...numbers(l.adjust)]) });
    const t = this.draw('adjust', [u.b, cur.v]);
    cur = this.lay(cur, t, l, { op: l.opacity, blend: l.blend, mask: !!l.mask, atop: true });
    this.free(t);
    return cur;
  }
  seen(l) {
    if (this.film && l.offFilm) return false;
    if (!l.visible || !(l.opacity > 0)) return false;
    if (l.adjust) return !idle(l.adjust);
    if (l.group) return this.e.children(l).some(x => this.seen(x));
    return this.e.marked(l) || (!this.still && this.e.live?.target === l);
  }
  // Everything in this list, on top of cur.
  stack(items, cur) {
    for (const { base: l, clips } of runs(items)) {
      if (!this.seen(l)) continue;
      if (l.adjust) { cur = this.change(cur, l); continue; }
      const on = clips.filter(c => this.seen(c)), mask = !!l.mask, op = l.opacity;
      if (l.group && l.blend === 'pass through' && !on.length) {
        if (op === 1 && !mask) { cur = this.stack(this.e.children(l), cur); continue; }
        cur.holds++;
        const top = this.stack(this.e.children(l), cur);
        const t = this.lay(cur, top, l, { op, mask, fade: true });
        this.free(top); cur = t; continue;
      }
      const blend = l.blend === 'pass through' ? 'normal' : l.blend;
      if (!l.group && !on.length) { cur = this.lay(cur, null, l, { op, blend, mask }); continue; }
      let t = l.group ? this.stack(this.e.children(l), this.empty()) : this.lay(this.empty(), null, l, { mask });
      if (l.group && mask) { const m = this.lay(this.empty(), t, l, { mask }); this.free(t); t = m; }
      for (const c of on) {
        if (c.adjust) { t = this.change(t, c); continue; }
        const cb = c.blend === 'pass through' ? 'normal' : c.blend;
        if (c.group) { const g = this.stack(this.e.children(c), this.empty()); t = this.lay(t, g, c, { op: c.opacity, blend: cb, mask: !!c.mask, atop: true }); this.free(g); }
        else t = this.lay(t, null, c, { op: c.opacity, blend: cb, mask: !!c.mask, atop: true });
      }
      cur = this.lay(cur, t, l, { op, blend });
      this.free(t);
    }
    return cur;
  }
  // Draws items into target. tiles: which parts, or null for all. from: a finished picture to start on.
  render(target, items, { paper = true, tiles = null, from = null, still = false } = {}) {
    const e = this.e, BX = Math.ceil(e.w / BLOCK), BY = Math.ceil(e.h / BLOCK), boxes = new Map();
    this.still = still;
    if (tiles) for (const t of tiles) {
      const [x, y] = t.split(',').map(Number), k = Math.floor(x / PER) + ',' + Math.floor(y / PER), b = boxes.get(k) || [9e9, 9e9, 0, 0];
      boxes.set(k, [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x + 1), Math.max(b[3], y + 1)]);
    } else for (let y = 0; y < BY; y++) for (let x = 0; x < BX; x++) boxes.set(x + ',' + y, [x * PER, y * PER, (x + 1) * PER, (y + 1) * PER]);
    for (const [k, b] of boxes) {
      const [bx, by] = k.split(',').map(Number), ox = bx * BLOCK, oy = by * BLOCK;
      const x0 = b[0] * TILE, y0 = b[1] * TILE, w = Math.min(e.w, b[2] * TILE) - x0, h = Math.min(e.h, b[3] * TILE) - y0;
      if (w <= 0 || h <= 0) continue;
      this.org = [ox, oy]; this.cut = [x0 - ox, y0 - oy, w, h];
      this.enc = e.dev.createCommandEncoder(); this.slot = 0;
      let cur;
      if (from) { cur = this.get(); this.enc.copyTextureToTexture({ texture: from, origin: [x0, y0] }, { texture: cur, origin: [x0 - ox, y0 - oy] }, [w, h]); }
      else if (paper) { const p = e.paper; cur = this.draw('sheet', [this.uni({ op: p.on && p.show ? Math.min(1.4, p.amount * 1.2) : 0, mode: p.scale, color: [...p.color, 1] }), e.paperMap.v, e.repeat]); }
      else cur = this.empty();
      cur = this.stack(items, cur);
      this.enc.copyTextureToTexture({ texture: cur, origin: [x0 - ox, y0 - oy] }, { texture: target, origin: [x0, y0] }, [w, h]);
      this.free(cur);
      e.dev.queue.submit([this.enc.finish()]);
    }
  }
  // Called when layers change. What lies wholly under the active layer is kept ready, so strokes only redo the rest.
  refresh() {
    const e = this.e, top = e.children(null), r = runs(top);
    let a = e.layer;
    while (a?.parent) a = e.byId(a.parent);
    const i = Math.max(0, r.findIndex(x => x.base === a || x.clips.includes(a))), flat = r => r.flatMap(x => [x.base, ...x.clips]);
    const under = flat(r.slice(0, i));
    this.rest = flat(r.slice(i));
    if (under.some(l => this.seen(l))) { this.base = this.base || e.tex(e.w, e.h, 'rgba16float'); this.render(this.base, under); } else { this.base?.destroy(); this.base = null; }
    this.whole = true;
  }
  current() {
    const e = this.e;
    if (!this.out) { this.out = e.tex(e.w, e.h, 'rgba16float'); this.whole = true; }
    if (this.whole || this.stale.size) this.render(this.out, this.rest, { tiles: this.whole ? null : this.stale, from: this.base });
    this.whole = false; this.stale.clear();
    return this.out;
  }
}
