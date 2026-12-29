// Painting with several colours at once. A small patch of colours is carried under the brush, and each mark leaves
// the colours it holds where it touches. How dark the paint is still comes from the stroke itself; this only says
// which colour it has. Kept at half size, which is plenty for colour, and only while a stroke like this is about.
export const SIDE = 16;
const F16 = 'rgba16float';
const MARK = `
struct Un{res:vec2f,pad:vec2f};
struct D{a:vec4f,b:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var<storage,read> ds:array<D>;
@group(0) @binding(2) var K:texture_2d<f32>;
@group(0) @binding(3) var sm:sampler;
struct V{@builtin(position) p:vec4f,@location(0) q:vec2f,@location(1) @interpolate(flat) mid:vec2f,@location(2) @interpolate(flat) k:f32};
fn h(i:vec2i)->vec2f{let q=vec2f(i);return fract(sin(vec2f(dot(q,vec2f(127.1,311.7)),dot(q,vec2f(269.5,183.3))))*43758.5453);}
fn drift(p:vec2f)->vec2f{let i=vec2i(floor(p));let f=fract(p);let s=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2i(1,0)),s.x),mix(h(i+vec2i(0,1)),h(i+vec2i(1,1)),s.x),s.y);}
@vertex fn vs(@builtin(vertex_index) i:u32,@builtin(instance_index) n:u32)->V{
 let d=ds[n];let r=max(d.a.z,d.a.w)*select(1.,1.42,d.b.w>1.5)+4.;let q=vec2f(f32(i&1u)*2.-1.,f32(i>>1u)*2.-1.);let x=d.a.xy+q*r;
 // A wide brush lays its colours side by side. A fine one takes them in turn as it goes along.
 let k=mix(.15,.9,smoothstep(3.,26.,r));
 var o:V;o.p=vec4f(x.x/u.res.x*2.-1.,1.-x.y/u.res.y*2.,0.,1.);o.q=q;o.mid=(drift(d.a.xy/(30.+r*1.3))*1.5-.25)*(1.-k)+k*.5+(drift(d.a.xy/(60.+r*2.)+9.)-.5)*.16;o.k=k*.5;return o;}
@fragment fn fs(v:V)->@location(0) vec4f{
 let d=length(v.q);if(d>=1.){return vec4f(0.);}
 let a=mix(.05,.5,1.-smoothstep(.25,1.,d));
 return vec4f(textureSampleLevel(K,sm,clamp(v.mid+v.q*v.k,vec2f(.03),vec2f(.97)),0.).rgb*a,a);}
`;
const JOIN = `
@group(0) @binding(0) var<uniform> mean:vec4f;
@group(0) @binding(1) var A:texture_2d<f32>;
@group(0) @binding(2) var B:texture_2d<f32>;
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let c=vec2i(q.xy);let t=textureLoad(B,c,0);let s=t+textureLoad(A,c,0)*(1.-t.a);
 if(s.a<.004){return vec4f(mean.rgb,1.);}return vec4f(s.rgb/s.a,1.);}
`;
export const INKED = `
fn inked(I:texture_2d<f32>,p:vec2f)->vec3f{let s=p*.5-.5;let i=vec2i(floor(s));let f=fract(s);let m=vec2i(textureDimensions(I))-1;let z=vec2i(0);
 return mix(mix(textureLoad(I,clamp(i,z,m),0).rgb,textureLoad(I,clamp(i+vec2i(1,0),z,m),0).rgb,f.x),mix(textureLoad(I,clamp(i+vec2i(0,1),z,m),0).rgb,textureLoad(I,clamp(i+vec2i(1,1),z,m),0).rgb,f.x),f.y);}
`;
export function manyPipes(d) {
  const m = d.createShaderModule({ code: MARK }), j = d.createShaderModule({ code: JOIN }), over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
  return {
    inkMark: d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'vs' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format: F16, blend: { color: over, alpha: over } }] }, primitive: { topology: 'triangle-strip' } }),
    inkJoin: d.createRenderPipeline({ layout: 'auto', vertex: { module: j, entryPoint: 'full' }, fragment: { module: j, entryPoint: 'fs', targets: [{ format: F16 }] } }),
  };
}
export class Ink {
  constructor(e, w, h) {
    this.e = e; this.W = Math.ceil(w / 2); this.H = Math.ceil(h / 2);
    this.laid = e.tex(this.W, this.H, F16); this.tail = e.tex(this.W, this.H, F16); this.out = e.tex(this.W, this.H, F16);
    this.patch = e.tex(SIDE, SIDE, 'rgba8unorm'); this.uni = e.uni([this.W * 2, this.H * 2, 0, 0]);
  }
  destroy() { for (const t of [this.laid, this.tail, this.out, this.patch]) t.destroy(); this.uni.destroy(); this.mean?.destroy(); }
  // colors: SIDE × SIDE colours, three bytes each
  begin(colors, mean) {
    const px = new Uint8Array(SIDE * SIDE * 4).fill(255); for (let i = 0; i < SIDE * SIDE; i++) px.set(colors.subarray(i * 3, i * 3 + 3), i * 4);
    this.e.dev.queue.writeTexture({ texture: this.patch }, px, { bytesPerRow: SIDE * 4 }, [SIDE, SIDE]);
    this.mean?.destroy(); this.mean = this.e.uni([...mean, 1]); this.wipe();
  }
  wipe() { const enc = this.e.dev.createCommandEncoder(); for (const t of [this.laid, this.tail]) this.e.pass(enc, t.v, 'clear').end(); this.join(enc, 0, 0, this.W * 2, this.H * 2); this.e.dev.queue.submit([enc.finish()]); }
  mark(enc, buf, n, tail) {
    const p = this.e.pass(enc, (tail ? this.tail : this.laid).v, tail ? 'clear' : 'load');
    if (n) { p.setPipeline(this.e.pipe.inkMark); p.setBindGroup(0, this.e.bind('inkMark', [this.uni, buf, this.patch.v, this.e.linear])); p.draw(4, n); }
    p.end();
  }
  join(enc, x, y, w, h) { // the area is given in whole picture pixels
    const a = Math.max(0, (x >> 1) - 2), b = Math.max(0, (y >> 1) - 2), c = Math.min(this.W, Math.ceil((x + w) / 2) + 2), d = Math.min(this.H, Math.ceil((y + h) / 2) + 2); if (c <= a || d <= b) return;
    const p = this.e.pass(enc, this.out.v); p.setPipeline(this.e.pipe.inkJoin); p.setBindGroup(0, this.e.bind('inkJoin', [this.mean, this.laid.v, this.tail.v])); p.setScissorRect(a, b, c - a, d - b); p.draw(3); p.end();
  }
}
