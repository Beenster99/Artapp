// Live oils. The brush is a small patch of paint that travels with the stroke and turns with it. Every bristle picks up
// some of the colour it passes over, mixes it into its own, and lays the result back down, so colours streak and blend on the canvas.
// Each layer painted on this way also remembers how thick its paint is (layer.high). The light on that relief is part of the
// layer's colours, so every other tool, export and blend mode sees finished paint. Before oil touches a place again the light is
// taken back off, and afterwards it is put back on, which is why oil never dries: it can be worked again at any time, even after reopening.

// Mixes as pigments do (blue and yellow make green). A colour becomes how much light it absorbs and scatters in eight bands from
// violet to red, those are averaged, and the answer is turned back into a colour. Two equal colours give exactly that colour.
const PIGMENT = `
const B1=mat3x4f(0.1572,0.0018,-0.0093,-0.0313,-0.0018,-0.0027,0.2336,0.9995,0.8446,1.0009,0.7758,0.0318);const B2=mat3x4f(-0.0368,0.2721,1.0184,1.0069,1.0021,0.7004,-0.0089,-0.0035,0.0347,0.0275,-0.0096,-0.0034);
const T1=mat4x3f(0.0226,-0.0252,0.1964,0.0387,-0.0588,0.6183,-0.0692,0.059,0.2803,-0.2004,0.3145,0.0237);const T2=mat4x3f(-0.0837,0.4841,-0.0546,0.4382,0.2661,-0.0464,0.6459,-0.0188,-0.0149,0.2078,-0.0208,-0.0028);
fn bands(m:mat3x4f,c:vec3f)->vec4f{return clamp(m*c,vec4f(0.),vec4f(1.))*.988+.0108;}
fn rgbOf(a:vec4f,b:vec4f)->vec3f{return T1*((a-.0108)/.988)+T2*((b-.0108)/.988);}
fn ks(r:vec4f)->vec4f{return (1.-r)/sqrt(r);}
fn back(z:vec4f)->vec4f{let q=(sqrt(z*z+4.)-z)*.5;return q*q;}
fn pigment(x:vec3f,y:vec3f,t:f32)->vec3f{
 if(t<=0.){return x;}if(t>=1.){return y;}
 let a=max(x,vec3f(0.));let b=max(y,vec3f(0.));let u=a*a;let v=b*b;
 let a1=bands(B1,u);let a2=bands(B2,u);let b1=bands(B1,v);let b2=bands(B2,v);
 let m=rgbOf(back(mix(ks(a1),ks(b1),t)),back(mix(ks(a2),ks(b2),t)));
 return sqrt(max(m+mix(u-rgbOf(a1,a2),v-rgbOf(b1,b2),t),vec3f(0.)));}
`;
// The brush itself. l is a place in the brush: x along the stroke, y across it, both from -1 to 1.
const BRUSH = `
struct Un{org:vec2f,at:vec2f,r:vec2f,rot:vec2f,doc:vec2f,press:f32,lay:f32,pick:f32,feed:f32,load:f32,thick:f32,corner:f32,hairs:f32,freq:f32,salt:f32,trip:f32,paperK:f32,paperS:f32,flags:f32};
@group(0) @binding(0) var<uniform> u:Un;
fn has(b:u32)->bool{return (u32(u.flags)&b)!=0u;}
fn rnd(p:vec2f)->f32{let q=fract(p*vec2f(.1031,.1030)+u.salt*.013);let s=q+dot(q,q.yx+33.33);return fract((s.x+s.y)*(s.x*7.13+s.y*3.71));}
fn cloud(p:vec2f)->f32{let i=floor(p);let f=p-i;let s=f*f*(3.-2.*f);return mix(mix(rnd(i),rnd(i+vec2f(1.,0.)),s.x),mix(rnd(i+vec2f(0.,1.)),rnd(i+vec2f(1.,1.)),s.x),s.y);}
fn hair(l:vec2f)->f32{let y=l.y*u.freq+100.;return smoothstep(.18,.82,.5*cloud(vec2f(l.x*1.1+7.,y))+.22*cloud(vec2f(l.x*1.7+3.,y*2.3))+.28*cloud(vec2f(l.x*.6+5.,y*.27)));}
fn foot(l:vec2f)->f32{let a=pow(abs(l),vec2f(u.corner));let d=pow(a.x+a.y,1./u.corner);return clamp((1.-d)*min(u.r.x,u.r.y)+.5,0.,1.);}
// A light touch or a dry brush only reaches the high points.
fn feel(h:f32,k:f32)->f32{return mix(1.,smoothstep(0.,1.,(u.press*mix(.55,1.,u.load)*1.6-(1.-h))/.6),k);}
fn tooth(h:f32)->f32{return mix(1.,smoothstep(0.,1.,(u.press*mix(.5,1.,u.load)*1.6+.22-(1.-h))/.6),u.paperK);} // paint is soft, so it gets into the paper sooner than a pencil does
// Some bristles take up more than others, which is what makes the streaks.
fn greed(l:vec2f)->f32{let y=l.y*u.freq*.85+160.;let c=.6*cloud(vec2f(l.x*.5+2.,y))+.4*cloud(vec2f(l.x*.5+9.,y*2.1));return .12+2.6*smoothstep(.25,.85,c)*c;}
`;
const PICK = BRUSH + PIGMENT + `
@group(0) @binding(1) var Work:texture_2d<f32>;
@group(0) @binding(2) var Held:texture_2d<f32>;
@group(0) @binding(3) var Own:texture_2d<f32>;
@group(0) @binding(4) var paper:texture_2d<f32>;
@group(0) @binding(5) var sm:sampler;
@group(0) @binding(6) var rep:sampler;
@group(0) @binding(7) var held:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) g:vec3u){
 let i=vec2i(g.xy);let uv=(vec2f(i)+.5)/vec2f(textureDimensions(Held));let l=uv*2.-1.;
 let own=textureSampleLevel(Own,sm,vec2f(uv.y,smoothstep(.15,.85,cloud(vec2f(3.,l.y*u.freq*.7+220.)))),0.).rgb; // several colours: side by side, bristle by bristle
 let clean=has(2u);
 var c=textureLoad(Held,i,0);if(has(1u)){c=vec4f(own,select(1.,0.,clean));}
 let e=l*u.r;let p=u.at+vec2f(u.rot.x*e.x-u.rot.y*e.y,u.rot.y*e.x+u.rot.x*e.y);
 if(foot(l*.97)>0.&&all(p>=vec2f(0.))&&all(p<u.doc)){
  let here=textureLoad(Work,vec2i(p),0);let m=feel(hair(l),u.hairs)*tooth(textureSampleLevel(paper,rep,p/(1024.*u.paperS),0.).r);
  let k=1.-exp(-u.pick*m*greed(l));let w=k*here.a;
  if(w>0.){c=vec4f(pigment(c.rgb,here.rgb/max(here.a,1e-4),w/max(w+c.a*(1.-k),1e-4)),c.a);}
  if(clean){c.a=mix(c.a,here.a,k);}}
 if(!clean){c=vec4f(pigment(c.rgb,own,1.-exp(-u.feed/(.4+greed(l)))),1.);}
 textureStore(held,i,c);}
`;
const LAY = BRUSH + PIGMENT + `
@group(0) @binding(1) var Work:texture_2d<f32>;
@group(0) @binding(2) var High:texture_2d<f32>;
@group(0) @binding(3) var Held:texture_2d<f32>;
@group(0) @binding(4) var paper:texture_2d<f32>;
@group(0) @binding(5) var Sel:texture_2d<f32>;
@group(0) @binding(6) var sm:sampler;
@group(0) @binding(7) var rep:sampler;
@group(0) @binding(8) var outC:texture_storage_2d<rgba16float,write>;
@group(0) @binding(9) var outH:texture_storage_2d<r32float,write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) g:vec3u){
 let i=vec2i(g.xy);if(any(i>=vec2i(textureDimensions(outC)))){return;}
 let q=i+vec2i(u.org);if(any(q<vec2i(0))||any(q>=vec2i(u.doc))){return;}
 let here=textureLoad(Work,q,0);let old=textureLoad(High,q,0).r;var o=here;var tall=old;
 let c=vec2f(q)+.5;let d=c-u.at;let l=vec2f(u.rot.x*d.x+u.rot.y*d.y,-u.rot.y*d.x+u.rot.x*d.y)/u.r;let f=foot(l);
 if(f>0.){
  let h=hair(l);let b=textureSampleLevel(Held,sm,l*.5+.5,0.);
  var k=(1.-exp(-u.lay*f*feel(h,u.hairs)*tooth(textureSampleLevel(paper,rep,c/(1024.*u.paperS),0.).r)))*b.a;
  if(has(4u)){k*=textureLoad(Sel,q,0).r;}
  if(has(8u)&&here.a<=0.){k=0.;}
  if(k>0.){
   let a=select(here.a+(1.-here.a)*k,here.a,has(8u));
   o=vec4f(pigment(here.rgb/max(here.a,1e-4),b.rgb,select(k/max(k+here.a*(1.-k),1e-5),1.,here.a<=1e-4))*a,a);
   let uneven=.65+.7*cloud(vec2f(u.trip*1.6,l.y*u.freq*.35+40.));
   let fresh=u.thick*(mix(.6,.12+.95*h,u.hairs)*uneven+.55*smoothstep(.72,.97,abs(l.y))+.7*smoothstep(.35,1.,l.x)*(1.-smoothstep(.7,1.,abs(l.y))));
   tall=mix(old,fresh+.3*min(old,8.),k);}}
 textureStore(outC,i,o);textureStore(outH,i,vec4f(tall,0.,0.,0.));}
`;
const PUT = BRUSH + `
@group(0) @binding(1) var FromC:texture_2d<f32>;
@group(0) @binding(2) var FromH:texture_2d<f32>;
@group(0) @binding(3) var toC:texture_storage_2d<rgba16float,write>;
@group(0) @binding(4) var toH:texture_storage_2d<r32float,write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) g:vec3u){
 let i=vec2i(g.xy);let p=i+vec2i(u.org);
 if(any(i>=vec2i(textureDimensions(FromC)))||any(p<vec2i(0))||any(p>=vec2i(u.doc))){return;}
 textureStore(toC,p,textureLoad(FromC,i,0));textureStore(toH,p,textureLoad(FromH,i,0));}
`;
// Light from the top left. It only ever moves a colour part of the way to white or black, so it can be taken off again exactly.
const LIGHT = `
@group(0) @binding(0) var C:texture_2d<f32>;
@group(0) @binding(1) var High:texture_2d<f32>;
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
fn at(p:vec2i)->f32{return textureLoad(High,clamp(p,vec2i(0),vec2i(textureDimensions(High))-1),0).r;}
fn shine(p:vec2i)->f32{let s=(at(p+vec2i(1,0))-at(p-vec2i(1,0)))*.3+(at(p+vec2i(0,1))-at(p-vec2i(0,1)))*.36;let t=tanh(clamp(s*1.05,-9.,9.));return select(t*.42,t*.3,t>0.);}
@fragment fn on(@builtin(position) q:vec4f)->@location(0) vec4f{
 let p=vec2i(q.xy);let c=textureLoad(C,p,0);let s=shine(p);return vec4f(c.rgb*(1.-abs(s))+max(s,0.)*c.a,c.a);}
@fragment fn off(@builtin(position) q:vec4f)->@location(0) vec4f{
 let p=vec2i(q.xy);let c=textureLoad(C,p,0);let s=shine(p);return vec4f((c.rgb-max(s,0.)*c.a)/(1.-abs(s)),c.a);}
`;
const SLOT = 256, SLOTS = 512, SIDE = 128, UNI = 96;

export function oilPipes(d) {
  const C = GPUShaderStage.COMPUTE, uni = { binding: 0, visibility: C, buffer: { hasDynamicOffset: true, minBindingSize: UNI } };
  const tex = (binding, sampleType = 'float') => ({ binding, visibility: C, texture: { sampleType } }), raw = b => tex(b, 'unfilterable-float'), sam = binding => ({ binding, visibility: C, sampler: {} }), out = (binding, format = 'rgba16float') => ({ binding, visibility: C, storageTexture: { access: 'write-only', format } });
  const make = (code, entries) => d.createComputePipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [d.createBindGroupLayout({ entries: [uni, ...entries] })] }), compute: { module: d.createShaderModule({ code }), entryPoint: 'main' } });
  const m = d.createShaderModule({ code: LIGHT }), light = fs => d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'full' }, fragment: { module: m, entryPoint: fs, targets: [{ format: 'rgba16float' }] } });
  return {
    oilPick: make(PICK, [tex(1), tex(2), tex(3), tex(4), sam(5), sam(6), out(7)]),
    oilLay: make(LAY, [tex(1), raw(2), tex(3), tex(4), tex(5), sam(6), sam(7), out(8), out(9, 'r32float')]),
    oilPut: make(PUT, [tex(1), raw(2), out(3), out(4, 'r32float')]),
    lightOn: light('on'), lightOff: light('off'),
  };
}
const make = (e, w, h, format) => { const X = GPUTextureUsage, t = e.dev.createTexture({ size: [w, h], format, usage: X.TEXTURE_BINDING | X.STORAGE_BINDING | X.COPY_SRC | X.COPY_DST | X.RENDER_ATTACHMENT }); t.v = t.createView(); return t; };
export const relief = (e, w, h) => make(e, w, h, 'r32float'); // how thick the paint of a layer is, in pixels

export class Oil {
  constructor(e, w, h) {
    this.e = e; this.w = w; this.h = h; this.held = []; this.R = 0;
    this.work = make(e, w, h, 'rgba16float'); // the layer without its light
    this.slots = e.dev.createBuffer({ size: SLOT * SLOTS, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }
  destroy() { this.work.destroy(); this.slots.destroy(); this.clear(); this.shed(); this.own?.destroy(); }
  clear() { for (const h of this.held) for (const t of h.two) t.destroy(); this.held = []; }
  shed() { this.patch?.destroy(); this.patchH?.destroy(); this.patch = this.patchH = null; }
  // layer: {tex, high}. many: several colours, SIDE x SIDE of them, spread across the brush.
  begin(brush, { layer, color, many = null, sel = null, lock = false }) {
    const R = Math.min(560, Math.ceil(brush.size / 2 * 1.56) + 2), key = [brush.id, many ? 'm' + many.join() : color.join()].join('/');
    if (R !== this.R) { this.shed(); this.R = R; this.patch = make(this.e, R * 2, R * 2, 'rgba16float'); this.patchH = make(this.e, R * 2, R * 2, 'r32float'); }
    if (brush.reload !== false || key !== this.key) { this.clear(); this.salt = Math.random() * 60; } // otherwise the brush keeps whatever is still on it
    this.key = key; this.brush = brush; this.layer = layer; this.sel = sel; this.lock = lock;
    const n = many ? Math.round(Math.sqrt(many.length / 3)) : 1, px = new Uint8Array(n * n * 4).fill(255);
    for (let i = 0; i < n * n; i++) px.set(many ? many.subarray(i * 3, i * 3 + 3) : color.map(v => Math.round(v * 255)), i * 4);
    this.own?.destroy(); this.own = this.e.tex(n, n, 'rgba8unorm'); this.e.dev.queue.writeTexture({ texture: this.own }, px, { bytesPerRow: n * 4 }, [n, n]);
    for (const h of this.held) h.at = null;
  }
  forget() { this.clear(); } // after a stroke that was dropped
  light(pipe, from, to, rects) {
    const enc = this.e.dev.createCommandEncoder(), p = this.e.pass(enc, to.v);
    p.setPipeline(this.e.pipe[pipe]); p.setBindGroup(0, this.e.bind(pipe, [from.v, this.layer.high.v]));
    for (const [x, y, w, h] of rects) if (w > 0 && h > 0) { p.setScissorRect(x, y, w, h); p.draw(3); }
    p.end(); this.e.dev.queue.submit([enc.finish()]);
  }
  load(tex, rects) { this.light('lightOff', tex, this.work, rects); }
  store(tex, rects) { this.light('lightOn', this.work, tex, rects); }
  paint(dabs) { // with symmetry, each copy of the brush has its own paint
    const n = dabs.copies || 1, each = dabs.length / n, list = [];
    for (let i = 0; i < each; i++) for (let c = 0; c < n; c++) list.push([c, dabs[c * each + i]]);
    for (let i = 0; i < list.length; i += SLOTS) this.run(list.slice(i, i + SLOTS));
  }
  run(list) {
    const { e, R, brush: b } = this, p = e.paper, f = new Float32Array(SLOT / 4 * list.length), size = R * 2, mix = b.mix ?? 0.5, hairs = b.grainOn ? b.grain : 0;
    const far = 2 * (400 ** (1 - (b.dry || 0))) + 1; // how many brush widths the paint lasts, if it runs out at all
    const steps = list.map(([c, v], i) => {
      const h = this.held[c] = this.held[c] || { two: [make(e, SIDE, SIDE, 'rgba16float'), make(e, SIDE, SIDE, 'rgba16float')], a: 0, at: null, gone: 0, first: true };
      const rx = Math.min(v[2], R), ry = Math.min(v[3], R), step = Math.max(h.at ? Math.min(ry, Math.hypot(v[0] - h.at[0], v[1] - h.at[1])) : 0, rx * 0.06);
      h.gone += step / ry;
      const left = b.opacity * (b.dry ? Math.exp(-h.gone / 2 / far) : 1), body = 0.6 + 0.4 * Math.min(1, ry / 60);
      f.set([Math.round(v[0]) - R, Math.round(v[1]) - R, v[0], v[1], rx, ry, Math.cos(v[4]), Math.sin(v[4]), this.w, this.h,
        v[5], (b.clean ? 2.2 : 2.6) * step / rx * (0.35 + 0.65 * left), (b.clean ? 1.6 : 2.6 * mix) * step / ry, (0.08 + 1.5 * (1 - mix) ** 2) * step / ry,
        left, (b.thick ?? 0.5) * (b.clean ? 0.6 : 0.35 + 0.65 * left) * body * Math.min(4.2, 0.9 + ry * 0.055), 2 + 8 * (b.shape || 0), hairs, Math.max(3, Math.min(ry / 1.6, 24 / (b.grainScale || 1))), this.salt, h.gone,
        p.on && b.paperOn !== false ? p.amount : 0, p.scale, (h.first ? 1 : 0) + (b.clean ? 2 : 0) + (this.sel ? 4 : 0) + (this.lock ? 8 : 0)], i * SLOT / 4);
      h.first = false; h.at = [v[0], v[1]]; h.a = 1 - h.a;
      return [h, 1 - h.a];
    });
    const d = e.dev, uni = { buffer: this.slots, offset: 0, size: UNI }, high = this.layer.high.v, bind = (pipe, res) => d.createBindGroup({ layout: e.pipe[pipe].getBindGroupLayout(0), entries: res.map((resource, binding) => ({ binding, resource })) });
    d.queue.writeBuffer(this.slots, 0, f);
    const groups = new Map(), group = (h, a) => { const k = this.held.indexOf(h) * 2 + a; if (!groups.has(k)) groups.set(k, [
      bind('oilPick', [uni, this.work.v, h.two[a].v, this.own.v, e.paperMap.v, e.linear, e.repeat, h.two[1 - a].v]),
      bind('oilLay', [uni, this.work.v, high, h.two[1 - a].v, e.paperMap.v, this.sel?.v || e.blank1.v, e.linear, e.repeat, this.patch.v, this.patchH.v])]); return groups.get(k); };
    const put = bind('oilPut', [uni, this.patch.v, this.patchH.v, this.work.v, high]), enc = d.createCommandEncoder(), c = enc.beginComputePass(), k = Math.ceil(size / 8);
    steps.forEach(([h, a], i) => {
      const [pick, lay] = group(h, a), at = [i * SLOT];
      c.setPipeline(e.pipe.oilPick); c.setBindGroup(0, pick, at); c.dispatchWorkgroups(SIDE / 8, SIDE / 8);
      c.setPipeline(e.pipe.oilLay); c.setBindGroup(0, lay, at); c.dispatchWorkgroups(k, k);
      c.setPipeline(e.pipe.oilPut); c.setBindGroup(0, put, at); c.dispatchWorkgroups(k, k);
    });
    c.end(); d.queue.submit([enc.finish()]);
  }
}
