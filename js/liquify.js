// Liquify: pushes paint about as if it were soft. The strokes never touch the paint itself. They bend a coarse
// map of "where each point comes from", and the layer is redrawn from its untouched original through that map,
// so any number of strokes costs one resampling, and Reconstruct can undo any part of it exactly.
import { TILE } from './wet.js';

const CELL = 4, F16 = 'rgba16float', SLOT = 256, SLOTS = 256, PAST = 20;
export const TOOLS = ['warp', 'twirl', 'pucker', 'bloat', 'push', 'smooth', 'back'], MOVES = new Set(['warp', 'push']); // the rest work while held still
const FULL = `@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}`;
const BEND = FULL + `
struct Un{at:vec2f,go:vec2f,r:f32,hard:f32,k:f32,tool:f32,sel:f32};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var D:texture_2d<f32>;
@group(0) @binding(2) var S:texture_2d<f32>;
fn at(c:vec2i)->vec2f{return textureLoad(D,clamp(c,vec2i(0),vec2i(textureDimensions(D))-1),0).rg;}
fn w(t:f32)->vec4f{return vec4f(((-.5*t+1.)*t-.5)*t,(1.5*t-2.5)*t*t+1.,((-1.5*t+2.)*t+.5)*t,(.5*t-.5)*t*t);}
fn read(p:vec2f)->vec2f{let q=p/${CELL}.-.5;let i=vec2i(floor(q));let f=fract(q);let a=w(f.x);let b=w(f.y);var r=vec2f(0.);
 for(var y=0;y<4;y++){for(var x=0;x<4;x++){r+=at(i+vec2i(x-1,y-1))*a[x]*b[y];}}return r;}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let c=vec2i(q.xy);let p=q.xy*${CELL}.;let old=at(c);let l=p-u.at;let d=length(l)/u.r;
 var m=1.-smoothstep(u.hard,1.,d);
 if(u.sel>.5){m*=textureLoad(S,min(vec2i(p),vec2i(textureDimensions(S))-1),0).r;}
 if(m<=0.){return vec4f(old,0.,0.);}
 var from_=p;
 if(u.tool<.5){from_=p-u.go*m;}
 else if(u.tool<1.5){let t=-u.k*m;from_=u.at+vec2f(l.x*cos(t)-l.y*sin(t),l.x*sin(t)+l.y*cos(t));}
 else if(u.tool<2.5){from_=u.at+l*(1.+u.k*m);}
 else if(u.tool<3.5){from_=u.at+l*(1.-u.k*m);}
 else if(u.tool<4.5){from_=p-vec2f(u.go.y,-u.go.x)*u.k*m;}
 else if(u.tool<5.5){let s=max(1,i32(u.r/${CELL}./10.));var a=vec2f(0.);for(var y=-2;y<=2;y++){for(var x=-2;x<=2;x++){a+=at(c+vec2i(x,y)*s)/25.;}}return vec4f(mix(old,a,min(1.,u.k*m)),0.,0.);}
 else{let n=old*(1.-min(1.,u.k*m));return vec4f(select(n,vec2f(0.),length(n)<.02),0.,0.);}
 return vec4f(from_-p+read(from_),0.,0.);}
`;
const BENT = FULL + `
@group(0) @binding(0) var<uniform> u:vec4f;
@group(0) @binding(1) var T:texture_2d<f32>;
@group(0) @binding(2) var D:texture_2d<f32>;
@group(0) @binding(3) var S:texture_2d<f32>;
fn at(c:vec2i)->vec4f{if(any(c<vec2i(0))||any(c>=vec2i(textureDimensions(T)))){return vec4f(0.);}return textureLoad(T,c,0);}
fn dd(c:vec2i)->vec2f{return textureLoad(D,clamp(c,vec2i(0),vec2i(textureDimensions(D))-1),0).rg;}
fn even(t:f32)->vec4f{let s=1.-t;return vec4f(s*s*s,3.*t*t*t-6.*t*t+4.,3.*s*s*s-6.*s*s+4.,t*t*t)/6.;} // a smooth curve through the map, so no facets show
fn far(p:vec2f)->vec2f{let q=p/${CELL}.-.5;let i=vec2i(floor(q));let f=fract(q);let a=even(f.x);let b=even(f.y);var r=vec2f(0.);
 for(var y=0;y<4;y++){for(var x=0;x<4;x++){r+=dd(i+vec2i(x-1,y-1))*a[x]*b[y];}}return r;}
fn lin(p:vec2f)->vec4f{let q=p-.5;let i=vec2i(floor(q));let f=fract(q);return mix(mix(at(i),at(i+vec2i(1,0)),f.x),mix(at(i+vec2i(0,1)),at(i+vec2i(1,1)),f.x),f.y);}
fn w(t:f32)->vec4f{return vec4f(((-.5*t+1.)*t-.5)*t,(1.5*t-2.5)*t*t+1.,((-1.5*t+2.)*t+.5)*t,(.5*t-.5)*t*t);}
fn cub(p:vec2f)->vec4f{let q=p-.5;let i=vec2i(floor(q));let f=fract(q);let a=w(f.x);let b=w(f.y);var r=vec4f(0.);
 for(var y=0;y<4;y++){for(var x=0;x<4;x++){r+=at(i+vec2i(x-1,y-1))*a[x]*b[y];}}
 let al=clamp(r.a,0.,1.);return vec4f(clamp(r.rgb,vec3f(0.),vec3f(al)),al);}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let c=vec2i(q.xy);let still=at(c);let m=far(q.xy);if(dot(m,m)<1e-6){return still;}
 let p=q.xy+m;let ex=far(q.xy+vec2f(1.,0.))-m+vec2f(1.,0.);let ey=far(q.xy+vec2f(0.,1.))-m+vec2f(0.,1.);
 let n=clamp(i32(ceil(max(length(ex),length(ey))-.3)),1,5);var o=vec4f(0.);
 if(n==1){o=cub(p);}else{for(var y=0;y<n;y++){for(var x=0;x<n;x++){let s=(vec2f(f32(x),f32(y))+.5)/f32(n)-.5;o+=lin(p+ex*s.x+ey*s.y);}}o/=f32(n*n);}
 if(u.x>.5){o=mix(still,o,textureLoad(S,c,0).r);}
 return o;}
`;
export function liquifyPipes(d) {
  const make = (code, format) => { const m = d.createShaderModule({ code }); return d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'full' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format }] } }); };
  return { bend: make(BEND, 'rg32float'), bent: make(BENT, F16) };
}

export const LiquifyActions = {
  beginWarp() {
    const l = this.onMask && this.layer.mask || this.layer;
    if (l.bare) return false;
    if (this.live) this.cancel();
    if (!(l.isMask ? l.used.size : this.marked(l))) return false;
    const pre = !l.isMask && this.isWet(l) ? [this.dryNow()] : []; if (pre.length) this.compose();
    const W = Math.ceil(this.w / CELL), H = Math.ceil(this.h / CELL), orig = this.tex(this.w, this.h, F16), enc = this.dev.createCommandEncoder();
    enc.copyTextureToTexture({ texture: l.tex }, { texture: orig }, [this.w, this.h]);
    const map = this.tex(W, H, 'rg32float'), next = this.tex(W, H, 'rg32float');
    this.pass(enc, map.v, 'clear').end(); this.dev.queue.submit([enc.finish()]);
    const mv = this.moving = { warp: true, pre, sel: this.sel, W, H, map, next, parts: [{ l, orig, used: new Set(l.used) }], tiles: new Set(), past: [], future: [], flag: this.uni([this.sel ? 1 : 0, 0, 0, 0]), slots: this.dev.createBuffer({ size: SLOT * SLOTS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }) };
    mv.free = () => { for (const t of [map, next, ...mv.past, ...mv.future]) t.destroy(); mv.slots.destroy(); };
    return true;
  },
  keepMap() { const mv = this.moving, t = this.tex(mv.W, mv.H, 'rg32float'), enc = this.dev.createCommandEncoder(); enc.copyTextureToTexture({ texture: mv.map }, { texture: t }, [mv.W, mv.H]); this.dev.queue.submit([enc.finish()]); return t; },
  startBend() { const mv = this.moving; mv.past.push(this.keepMap()); mv.count = (mv.count || 0) + 1; for (const t of mv.future.splice(0)) t.destroy(); if (mv.past.length > PAST) mv.past.shift().destroy(); },
  // list: {x, y, dx, dy, r, hard, k, tool} for each touch of the brush
  bend(list) {
    const mv = this.moving; if (!mv?.warp || !list.length) return;
    for (let n = 0; n < list.length; n += SLOTS) {
      const part = list.slice(n, n + SLOTS), f = new Float32Array(SLOT / 4 * part.length), enc = this.dev.createCommandEncoder();
      part.forEach((b, i) => f.set([b.x, b.y, b.dx || 0, b.dy || 0, b.r, b.hard, b.k, TOOLS.indexOf(b.tool), mv.sel ? 1 : 0], i * SLOT / 4));
      this.dev.queue.writeBuffer(mv.slots, 0, f);
      part.forEach((b, i) => {
        const x = Math.max(0, Math.floor((b.x - b.r) / CELL)), y = Math.max(0, Math.floor((b.y - b.r) / CELL)), w = Math.min(mv.W, Math.ceil((b.x + b.r) / CELL)) - x, h = Math.min(mv.H, Math.ceil((b.y + b.r) / CELL)) - y;
        if (w <= 0 || h <= 0) return;
        const p = this.pass(enc, mv.next.v);
        p.setPipeline(this.pipe.bend); p.setBindGroup(0, this.bind('bend', [{ buffer: mv.slots, offset: i * SLOT, size: 48 }, mv.map.v, mv.sel ? mv.sel.tex.v : this.blank1.v])); p.setScissorRect(x, y, w, h); p.draw(3); p.end();
        enc.copyTextureToTexture({ texture: mv.next, origin: [x, y] }, { texture: mv.map, origin: [x, y] }, [w, h]);
      });
      this.dev.queue.submit([enc.finish()]);
    }
    const near = new Set(); for (const b of list) this.touch(near, b.x, b.y, b.r + CELL * 3);
    for (const t of near) mv.tiles.add(t);
    this.redrawBent(near);
  },
  redrawBent(tiles) {
    const mv = this.moving, { l, orig } = mv.parts[0]; if (!tiles.size) return;
    const enc = this.dev.createCommandEncoder(), p = this.pass(enc, l.tex.v);
    p.setPipeline(this.pipe.bent); p.setBindGroup(0, this.bind('bent', [mv.flag, orig.v, mv.map.v, mv.sel ? mv.sel.tex.v : this.blank1.v]));
    for (const t of tiles) { const [x, y, w, h] = this.rect(t); p.setScissorRect(x, y, w, h); p.draw(3); l.used.add(t); }
    p.end(); this.dev.queue.submit([enc.finish()]); this.changed(tiles);
  },
  swapMap(from, to) { // one step back or forward while liquifying
    const mv = this.moving, t = from.pop(); if (!t) return false;
    to.push(this.keepMap()); mv.count += from === mv.past ? -1 : 1;
    const enc = this.dev.createCommandEncoder(); enc.copyTextureToTexture({ texture: t }, { texture: mv.map }, [mv.W, mv.H]); this.dev.queue.submit([enc.finish()]); t.destroy();
    this.redrawBent(mv.tiles); return true;
  },
  dropBend() { if (this.swapMap(this.moving.past, this.moving.future)) this.moving.future.pop().destroy(); }, // a stroke that was called off
  resetWarp() { const mv = this.moving; this.startBend(); const enc = this.dev.createCommandEncoder(); this.pass(enc, mv.map.v, 'clear').end(); this.dev.queue.submit([enc.finish()]); this.redrawBent(mv.tiles); },
  endWarp(keep) {
    const mv = this.moving, { l, orig, used } = mv.parts[0], tiles = [...mv.tiles];
    if (keep && mv.count && tiles.length) {
      const put = (from, to) => { const enc = this.dev.createCommandEncoder(); for (const t of tiles) { const [x, y, w, h] = this.rect(t); enc.copyTextureToTexture({ texture: from, origin: [x, y] }, { texture: to, origin: [x, y] }, [w, h]); } this.dev.queue.submit([enc.finish()]); };
      put(orig, l.tex); const e = this.snapshot(l, tiles); this.settle(l, tiles); this.redrawBent(mv.tiles);
      l.used = new Set([...used, ...tiles]); for (const t of tiles) l.dirty.add(t);
      const list = [...mv.pre, ...(l.vec ? [this.flat(l)] : []), e];
      this.moving = null; this.record(list.length > 1 ? { kind: 'group', list, bytes: list.reduce((a, x) => a + x.bytes, 0) } : e); this.onchange();
    } else {
      const enc = this.dev.createCommandEncoder(); enc.copyTextureToTexture({ texture: orig }, { texture: l.tex }, [this.w, this.h]); this.dev.queue.submit([enc.finish()]);
      l.used = used; this.moving = null;
      for (const e of [...mv.pre].reverse()) this.drop(this.step(e, -1));
    }
    mv.free(); orig.destroy(); this.compose();
  },
};
