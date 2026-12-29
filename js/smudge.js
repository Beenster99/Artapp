// Smudging. The brush carries a patch of paint along with it: at every step it picks up a little of what
// is under it and presses some of what it carries back down. It moves whole pixels, so nothing goes blurry by itself.
const SMEAR = `
struct Un{org:vec2f,at:vec2f,r:vec2f,rot:vec2f,doc:vec2f,flow:f32,soft:f32,keep:f32,width:f32,paperK:f32,paperS:f32,grainK:f32,grainS:f32,off:vec2f,flags:f32,lod:f32,press:f32};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var Work:texture_2d<f32>;
@group(0) @binding(2) var Held:texture_2d<f32>;
@group(0) @binding(3) var tip:texture_2d<f32>;
@group(0) @binding(4) var paper:texture_2d<f32>;
@group(0) @binding(5) var grain:texture_2d<f32>;
@group(0) @binding(6) var Sel:texture_2d<f32>;
@group(0) @binding(7) var sm:sampler;
@group(0) @binding(8) var rep:sampler;
@group(0) @binding(9) var held:texture_storage_2d<rgba16float,write>;
@group(0) @binding(10) var patchOut:texture_storage_2d<rgba16float,write>;
fn has(b:u32)->bool{return (u32(u.flags)&b)!=0u;}
fn feel(h:f32,k:f32)->f32{return mix(1.,smoothstep(0.,1.,(u.flow*(1.+u.width)-(1.-h))/u.width),k);} // a firmer touch reaches further into the hollows
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) g:vec3u){
 let i=vec2i(g.xy);if(any(i>=vec2i(textureDimensions(Held)))){return;}
 let p=i+vec2i(u.org);let q=clamp(p,vec2i(0),vec2i(u.doc)-1);let here=textureLoad(Work,q,0);
 if(has(1u)){textureStore(held,i,here);textureStore(patchOut,i,here);return;}
 let c=vec2f(p)+.5;let d=c-u.at;let l=vec2f(u.rot.x*d.x+u.rot.y*d.y,-u.rot.y*d.x+u.rot.x*d.y)/u.r;
 var m=0.;
 if(has(2u)){var v=l*.5+.5;if(has(4u)){v.y=1.-v.y;}if(all(v>vec2f(0.))&&all(v<vec2f(1.))){m=textureSampleLevel(tip,sm,v,u.lod).r;}}
 else{let e=length(l);m=clamp((1.-e)*u.r.y+.5,0.,1.)*mix(1.,1.-smoothstep(0.,1.,e),u.soft);}
 m*=u.press*feel(textureSampleLevel(paper,rep,c/(1024.*u.paperS),0.).r,u.paperK)*feel(textureSampleLevel(grain,rep,(c+u.off)/(1024.*u.grainS),0.).r,u.grainK);
 if(has(8u)){m*=textureLoad(Sel,q,0).r;}
 let carried=mix(here,textureLoad(Held,i,0),u.keep);
 var o=mix(here,carried,m);
 if(has(16u)){o=select(vec4f(0.),vec4f(o.rgb/max(o.a,1e-4)*here.a,here.a),o.a>1e-4&&here.a>0.);if(here.a>0.&&o.a==0.){o=here;}} // see-through parts stay as they are
 textureStore(held,i,carried);textureStore(patchOut,i,o);}
`;
const PUT = `
struct Un{org:vec2f,at:vec2f,r:vec2f,rot:vec2f,doc:vec2f};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var From:texture_2d<f32>;
@group(0) @binding(2) var work:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) g:vec3u){
 let i=vec2i(g.xy);let p=i+vec2i(u.org);
 if(any(i>=vec2i(textureDimensions(From)))||any(p<vec2i(0))||any(p>=vec2i(u.doc))){return;}
 textureStore(work,p,textureLoad(From,i,0));}
`;
const SLOT = 256, SLOTS = 512;

export function smudgePipes(d) {
  const C = GPUShaderStage.COMPUTE, tex = binding => ({ binding, visibility: C, texture: { sampleType: 'float' } }), sam = binding => ({ binding, visibility: C, sampler: {} }), out = binding => ({ binding, visibility: C, storageTexture: { access: 'write-only', format: 'rgba16float' } });
  const uni = { binding: 0, visibility: C, buffer: { hasDynamicOffset: true, minBindingSize: 96 } };
  const make = (code, entries) => d.createComputePipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [d.createBindGroupLayout({ entries })] }), compute: { module: d.createShaderModule({ code }), entryPoint: 'main' } });
  return { smear: make(SMEAR, [uni, ...[1, 2, 3, 4, 5, 6].map(tex), sam(7), sam(8), out(9), out(10)]), putBack: make(PUT, [uni, tex(1), out(2)]) };
}

export class Smudge {
  constructor(e, w, h) {
    const X = GPUTextureUsage;
    this.e = e; this.w = w; this.h = h; this.held = []; this.R = 0;
    this.make = (a, b) => { const t = e.dev.createTexture({ size: [a, b], format: 'rgba16float', usage: X.TEXTURE_BINDING | X.STORAGE_BINDING | X.COPY_SRC | X.COPY_DST }); t.v = t.createView(); return t; };
    this.work = this.make(w, h);
    this.slots = e.dev.createBuffer({ size: SLOT * SLOTS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }
  destroy() { this.work.destroy(); this.slots.destroy(); this.clear(); }
  clear() { for (const h of this.held) for (const t of h.two) t.destroy(); this.patch?.destroy(); this.held = []; this.patch = null; }
  begin(brush, { sel = null, lock = false }) {
    const t = this.e.tipOf(brush, true), R = Math.min(720, Math.ceil(brush.size / 2 * 1.3 * (brush.side > 1 ? brush.side * 2 : 1) * (t ? 1.42 : 1)) + 2);
    if (R !== this.R) { this.clear(); this.R = R; this.patch = this.make(R * 2, R * 2); }
    this.brush = brush; this.tip = t; this.sel = sel; this.lock = lock; this.off = [Math.random() * 1024, Math.random() * 1024];
    for (const h of this.held) h.at = null;
  }
  copy(from, to, rects) { const enc = this.e.dev.createCommandEncoder(); for (const [x, y, w, h] of rects) enc.copyTextureToTexture({ texture: from, origin: [x, y] }, { texture: to, origin: [x, y] }, [w, h]); this.e.dev.queue.submit([enc.finish()]); }
  load(tex, rects) { this.copy(tex, this.work, rects); }
  store(tex, rects) { this.copy(this.work, tex, rects); }
  // With symmetry, each copy of the brush carries its own paint. dabs.copies says how many copies follow one another.
  paint(dabs) {
    const n = dabs.copies || 1, each = dabs.length / n, list = [];
    for (let i = 0; i < each; i++) for (let c = 0; c < n; c++) list.push([c, dabs[c * each + i]]);
    for (let i = 0; i < list.length; i += SLOTS) this.run(list.slice(i, i + SLOTS));
  }
  run(list) {
    const { e, R, brush: b, tip } = this, p = e.paper, f = new Float32Array(SLOT / 4 * list.length), size = R * 2;
    const reach = 0.12 + 0.5 * b.opacity / (1.03 - b.opacity); // how many brush widths the paint is carried, more or less
    const steps = list.map(([c, v], i) => {
      const h = this.held[c] = this.held[c] || { two: [this.make(size, size), this.make(size, size)], a: 0, at: null };
      const rx = Math.min(v[2], R), ry = Math.min(v[3], R), gone = h.at ? Math.hypot(v[0] - h.at[0], v[1] - h.at[1]) : 0, first = !h.at;
      f.set([Math.round(v[0]) - R, Math.round(v[1]) - R, v[0], v[1], rx, ry, Math.cos(v[4]), Math.sin(v[4]), this.w, this.h, v[5], v[6], Math.exp(-gone / (Math.max(rx, ry) * 2 * reach)), 0.9,
        p.on && b.paperOn !== false ? p.amount : 0, p.scale, b.grainOn ? b.grain : 0, b.grainScale, ...this.off, (first ? 1 : 0) + (tip ? 2 : 0) + (v[7] > 2.5 ? 4 : 0) + (this.sel ? 8 : 0) + (this.lock ? 16 : 0), tip ? Math.max(0, Math.log2(tip.width / (rx * 2))) : 0,
        1 - (1 - Math.min(0.98, v[5])) ** (gone / (Math.min(rx, ry) * 0.12))], i * SLOT / 4);
      h.at = [v[0], v[1]]; h.a = 1 - h.a;
      return [h, 1 - h.a];
    });
    const d = e.dev, uni = { buffer: this.slots, offset: 0, size: 96 }, bind = (pipe, res) => d.createBindGroup({ layout: e.pipe[pipe].getBindGroupLayout(0), entries: res.map((resource, binding) => ({ binding, resource })) });
    d.queue.writeBuffer(this.slots, 0, f);
    const grain = e.grainOf(b).v, groups = new Map(), group = (h, a) => { const k = this.held.indexOf(h) * 2 + a; if (!groups.has(k)) groups.set(k, bind('smear', [uni, this.work.v, h.two[a].v, (tip || e.blank1).v, e.paperMap.v, grain, this.sel?.v || e.blank1.v, e.mipped, e.repeat, h.two[1 - a].v, this.patch.v])); return groups.get(k); };
    const back = bind('putBack', [uni, this.patch.v, this.work.v]), enc = d.createCommandEncoder(), c = enc.beginComputePass(), k = Math.ceil(size / 8);
    steps.forEach(([h, a], i) => {
      c.setPipeline(e.pipe.smear); c.setBindGroup(0, group(h, a), [i * SLOT]); c.dispatchWorkgroups(k, k);
      c.setPipeline(e.pipe.putBack); c.setBindGroup(0, back, [i * SLOT]); c.dispatchWorkgroups(k, k);
    });
    c.end(); d.queue.submit([enc.finish()]);
  }
}
