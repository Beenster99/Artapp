// Adjustment layers: they hold no paint, only settings, and change the colours of what is under them.
// The ranges and names match Photoshop's, so they survive a trip through a PSD.
export const RANGES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];
export const KINDS = { bright: 'Brightness and contrast', hue: 'Hue and saturation', balance: 'Colour balance' };
const three = v => [0, 1, 2].map(i => Math.max(-100, Math.min(100, Math.round(+v?.[i]) || 0)));
const turn = v => { const [, s, l] = three(v); return [Math.max(-180, Math.min(180, Math.round(+v?.[0]) || 0)), s, l]; };
// Settings from a file or an older version, made safe. Gives null for something that is not an adjustment.
export function clean(a) {
  if (!a || !Object.hasOwn(KINDS, a.kind)) return null;
  if (a.kind === 'bright') return { kind: 'bright', b: Math.max(-150, Math.min(150, Math.round(+a.b) || 0)), c: Math.max(-50, Math.min(100, Math.round(+a.c) || 0)) };
  if (a.kind === 'balance') return { kind: 'balance', low: three(a.low), mid: three(a.mid), high: three(a.high), keep: a.keep !== false };
  const o = { kind: 'hue', all: turn(a.all) };
  for (const r of RANGES) if (a[r]?.some?.(v => v)) o[r] = turn(a[r]);
  return o;
}
export const fresh = kind => clean({ kind });
export const idle = a => a.kind === 'bright' ? !a.b && !a.c : a.kind === 'hue' ? ![a.all, ...RANGES.map(r => a[r])].some(v => v?.some(x => x)) : ![a.low, a.mid, a.high].some(v => v.some(x => x));

/* ---------- on the graphics chip ---------- */
export const ADJUST = `
struct Un{kind:vec4f,p:array<vec4f,7>};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var Back:texture_2d<f32>;
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
fn hsl(c:vec3f)->vec3f{
 let x=max(c.r,max(c.g,c.b));let n=min(c.r,min(c.g,c.b));let d=x-n;let l=(x+n)*.5;if(d<1e-5){return vec3f(0.,0.,l);}
 var h=(c.r-c.g)/d+4.;if(x==c.r){h=(c.g-c.b)/d;}else if(x==c.g){h=(c.b-c.r)/d+2.;}
 return vec3f(fract(h/6.),d/max(1e-5,1.-abs(2.*l-1.)),l);}
fn rgb(q:vec3f)->vec3f{
 let k=clamp(abs(fract(vec3f(q.x)+vec3f(0.,2.,1.)/3.)*6.-3.)-1.,vec3f(0.),vec3f(1.));
 return q.z+min(q.y,1.)*(k-.5)*(1.-abs(2.*q.z-1.));}
fn curve(v:f32)->f32{ // both ends stay put, so nothing is cut off
 var x=v;let b=u.p[0].x;let c=u.p[0].y;
 if(b>0.){x=1.-pow(1.-x,1.+1.6*b);}else{x=pow(x,1.-1.6*b);}
 if(c<0.){return .5+(x-.5)*(1.+c);}
 let k=1.+1.8*c;if(x<.5){return .5*pow(2.*x,k);}return 1.-.5*pow(2.-2.*x,k);}
fn hue(c:vec3f)->vec3f{
 let q=hsl(c);let chroma=max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b));var t=u.p[0].xyz;let some=smoothstep(0.,.05,chroma);
 for(var i=0;i<6;i++){let d=abs(fract(q.x-f32(i)/6.+.5)-.5)*360.;t+=u.p[i+1].xyz*clamp((45.-d)/30.,0.,1.)*some;}
 var o=c;if(t.x!=0.){o=rgb(vec3f(q.x+t.x/360.,q.y,q.z));}
 let s=clamp(t.y/100.,-1.,1.);
 if(s>0.){let a=select(1.-s,q.y,q.y+s>=1.);o+=(o-q.z)*(1./max(a,1e-3)-1.);}else{o+=(o-q.z)*s;}
 o=clamp(o,vec3f(0.),vec3f(1.));
 let l=clamp(t.z/100.,-1.,1.);if(l>0.){return mix(o,vec3f(1.),l);}return o*(1.+l);}
fn balance(c:vec3f)->vec3f{
 let l=vec3f(hsl(c).z);let a=.25;let b=.333;
 let lo=clamp((l-b)/-a+.5,vec3f(0.),vec3f(1.))*.7;let hi=clamp((l+b-1.)/a+.5,vec3f(0.),vec3f(1.))*.7;
 let mi=clamp((l-b)/a+.5,vec3f(0.),vec3f(1.))*clamp((l+b-1.)/-a+.5,vec3f(0.),vec3f(1.))*.7;
 var o=clamp(c+(u.p[0].xyz*lo+u.p[1].xyz*mi+u.p[2].xyz*hi)/100.,vec3f(0.),vec3f(1.));
 if(u.kind.y>.5){let q=hsl(o);o=clamp(rgb(vec3f(q.x,min(q.y,1.),l.x)),vec3f(0.),vec3f(1.));}
 return o;}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let t=textureLoad(Back,vec2i(q.xy),0);if(t.a<1e-4){return vec4f(0.);}
 let c=clamp(t.rgb/t.a,vec3f(0.),vec3f(1.));var o=c;
 if(u.kind.x<.5){o=vec3f(curve(c.r),curve(c.g),curve(c.b));}else if(u.kind.x<1.5){o=hue(c);}else{o=balance(c);}
 return vec4f(o,1.);}
`;
export function numbers(a) {
  const f = new Float32Array(32), put = (i, v) => v && f.set(v, 4 + i * 4);
  f[0] = { bright: 0, hue: 1, balance: 2 }[a.kind];
  if (a.kind === 'bright') put(0, [a.b / 150, a.c / 100]);
  else if (a.kind === 'hue') { put(0, a.all); RANGES.forEach((r, i) => put(i + 1, a[r])); }
  else { f[1] = a.keep ? 1 : 0; put(0, a.low); put(1, a.mid); put(2, a.high); }
  return f;
}

/* ---------- PSD ---------- */
export function toPsd(a) {
  if (a.kind === 'bright') return { type: 'brightness/contrast', brightness: a.b, contrast: a.c, meanValue: 127, useLegacy: false, labColorOnly: false, auto: false };
  const bal = ([cyanRed, magentaGreen, yellowBlue]) => ({ cyanRed, magentaGreen, yellowBlue });
  if (a.kind === 'balance') return { type: 'color balance', shadows: bal(a.low), midtones: bal(a.mid), highlights: bal(a.high), preserveLuminosity: a.keep };
  const ch = ([hue, saturation, lightness] = [0, 0, 0], at = 0) => ({ a: (at + 315) % 360, b: (at + 345) % 360, c: (at + 15) % 360, d: (at + 45) % 360, hue, saturation, lightness });
  return { type: 'hue/saturation', master: { ...ch(a.all), a: 0, b: 0, c: 0, d: 0 }, ...Object.fromEntries(RANGES.map((r, i) => [r, ch(a[r], i * 60)])) };
}
export function fromPsd(p) { // null if ArtApp has nothing like it
  const bal = v => [v?.cyanRed, v?.magentaGreen, v?.yellowBlue], ch = v => v && [v.hue > 180 ? v.hue - 360 : v.hue, v.saturation, v.lightness];
  if (p.type === 'brightness/contrast') return clean({ kind: 'bright', b: p.brightness, c: p.contrast });
  if (p.type === 'color balance') return clean({ kind: 'balance', low: bal(p.shadows), mid: bal(p.midtones), high: bal(p.highlights), keep: p.preserveLuminosity });
  if (p.type === 'hue/saturation') return clean({ kind: 'hue', all: ch(p.master), ...Object.fromEntries(RANGES.map(r => [r, ch(p[r])])) });
  return null;
}
