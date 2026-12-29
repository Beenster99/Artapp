// WebGPU programs. Colour is stored premultiplied and sRGB-encoded, so layers
// blend the same way here as they do in Photoshop-style files.

import { INKED } from './many.js';
const FULL = `
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
`;

// One brush mark. Marks add up to a "dose" of graphite; texture is applied afterwards.
export const DAB = `
struct Un{res:vec2f,pad:vec2f};
struct D{a:vec4f,b:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var<storage,read> ds:array<D>;
struct V{@builtin(position) p:vec4f,@location(0) q:vec2f,@location(1) @interpolate(flat) b:vec4f,@location(2) @interpolate(flat) r:f32};
@vertex fn vs(@builtin(vertex_index) i:u32,@builtin(instance_index) n:u32)->V{
 let d=ds[n];let q=vec2f(f32(i&1u)*2.-1.,f32(i>>1u)*2.-1.);
 let g=1.+1./max(d.a.w,.5);let e=q*g*d.a.zw;let c=cos(d.b.x);let s=sin(d.b.x);
 let x=d.a.xy+vec2f(c*e.x-s*e.y,s*e.x+c*e.y);
 var o:V;o.p=vec4f(x.x/u.res.x*2.-1.,1.-x.y/u.res.y*2.,0.,1.);o.q=q*g;o.b=d.b;o.r=d.a.w;return o;}
@fragment fn fs(v:V)->@location(0) vec4f{
 let d=length(v.q);let hard=clamp((1.-d)*v.r+.5,0.,1.);
 return vec4f(hard*mix(1.,1.-smoothstep(0.,1.,d),v.b.z)*v.b.y);}
`;

// The same, with a picture as the tip. An odd b.w means the picture is the other way round; from 4 up, it is one of four on a sheet.
export const PRINT = `
struct Un{res:vec2f,pad:vec2f};
struct D{a:vec4f,b:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var<storage,read> ds:array<D>;
@group(0) @binding(2) var tip:texture_2d<f32>;
@group(0) @binding(3) var sm:sampler;
struct V{@builtin(position) p:vec4f,@location(0) q:vec2f,@location(1) @interpolate(flat) k:f32};
@vertex fn vs(@builtin(vertex_index) i:u32,@builtin(instance_index) n:u32)->V{
 let d=ds[n];let q=vec2f(f32(i&1u)*2.-1.,f32(i>>1u)*2.-1.);
 let e=q*d.a.zw;let c=cos(d.b.x);let s=sin(d.b.x);
 let x=d.a.xy+vec2f(c*e.x-s*e.y,s*e.x+c*e.y);
 var o:V;o.p=vec4f(x.x/u.res.x*2.-1.,1.-x.y/u.res.y*2.,0.,1.);let w=u32(d.b.w+.5);o.q=vec2f(q.x,select(q.y,-q.y,(w&1u)==1u))*.5+.5;
 if(w>3u){let k=(w-4u)>>1u;o.q=(o.q+vec2f(f32(k&1u),f32(k>>1u)))*.5;}o.k=d.b.y;return o;}
@fragment fn fs(v:V)->@location(0) vec4f{return vec4f(textureSample(tip,sm,v.q).r*v.k);}
`;

// One mark of an ink nib: an ellipse, or a square-ended nib as b.w nears 1, with an even edge however flat it is.
export const NIB = `
struct Un{res:vec2f,pad:vec2f};
struct D{a:vec4f,b:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var<storage,read> ds:array<D>;
struct V{@builtin(position) p:vec4f,@location(0) q:vec2f,@location(1) @interpolate(flat) b:vec4f,@location(2) @interpolate(flat) r:vec2f};
@vertex fn vs(@builtin(vertex_index) i:u32,@builtin(instance_index) n:u32)->V{
 let d=ds[n];let q=vec2f(f32(i&1u)*2.-1.,f32(i>>1u)*2.-1.);
 let e=q*(d.a.zw+1.);let c=cos(d.b.x);let s=sin(d.b.x);
 let x=d.a.xy+vec2f(c*e.x-s*e.y,s*e.x+c*e.y);
 var o:V;o.p=vec4f(x.x/u.res.x*2.-1.,1.-x.y/u.res.y*2.,0.,1.);o.q=e;o.b=d.b;o.r=d.a.zw;return o;}
@fragment fn fs(v:V)->@location(0) vec4f{
 let k=v.q/v.r;let f=length(k);var d=min(v.r.x,v.r.y);let g=length(k/v.r);if(g>1e-4){d=(1.-f)*f/g;}
 if(v.b.w>.01){let c=min(v.r.x,v.r.y)*(1.-v.b.w);let e=abs(v.q)-v.r+c;d=c-length(max(e,vec2f(0.)))-min(max(e.x,e.y),0.);}
 return vec4f(clamp(d+.5,0.,1.)*mix(1.,1.-smoothstep(0.,1.,f),v.b.z)*v.b.y);}
`;

// Turns the dose into tone. High points of a texture catch graphite first and low
// points fill in as the dose grows. Paper texture and brush texture are two
// independent terms: either can be zero without affecting the other.
export const RESOLVE = FULL + INKED + `
struct Un{paperK:f32,paperS:f32,grainK:f32,grainS:f32,off:vec2f,width:f32,sel:f32,inky:f32,creep:f32,full:f32,lock:f32,color:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var S:texture_2d<f32>;
@group(0) @binding(2) var T:texture_2d<f32>;
@group(0) @binding(3) var paper:texture_2d<f32>;
@group(0) @binding(4) var grain:texture_2d<f32>;
@group(0) @binding(5) var rep:sampler;
@group(0) @binding(6) var Sel:texture_2d<f32>;
@group(0) @binding(7) var L:texture_2d<f32>;
@group(0) @binding(8) var I:texture_2d<f32>;
// A pencil only gets so dark, however often it goes over the same place: u.full, or 0 for paint without such a limit.
// Firm marks are there at once, so going over them again changes nothing. Lighter ones still build up, to half way
// between their own tone and the darkest; past that you have to press harder. On bare paper this changes nothing.
fn room(tone:f32,q:vec2f)->f32{
 if(u.full<=0.||tone<=0.){return tone;}
 var d=textureLoad(L,vec2i(q),0);if(u.lock>.5){d=vec4f(d.rgb/max(d.a,1e-4),1.);}
 let c=select(u.color.rgb,inked(I,q),u.color.a>.5);
 // How much of this colour is already here: the most that could be taken out and leave a possible colour behind.
 let most=min(select(vec3f(1.),d.rgb/max(c,vec3f(.004)),c>vec3f(.004)),select(vec3f(1.),(vec3f(d.a)-d.rgb)/max(1.-c,vec3f(.004)),c<vec3f(.996)));
 let has=clamp(min(d.a,min(most.r,min(most.g,most.b))),0.,1.);
 return tone*max(0.,1.-has/(u.full*mix(.5,1.,min(tone,1.))))/max(1.-has,1e-4);}
fn caught(m:f32,h:f32)->f32{return smoothstep(0.,1.,(m*(1.+u.width)-(1.-h))/u.width);}
// How much a texture catches here. Grain finer than a pixel is averaged over the pixel, so a small grain size looks smooth instead of like static.
fn tooth(map:texture_2d<f32>,m:f32,q:vec2f,scale:f32)->f32{
 let n=i32(clamp(ceil(1./scale-.01),1.,5.));if(n<2){return caught(m,textureSampleLevel(map,rep,q/(1024.*scale),0.).r);}
 var s=0.;for(var i=0;i<n*n;i++){let o=(vec2f(f32(i%n),f32(i/n))+.5)/f32(n)-.5;s+=caught(m,textureSampleLevel(map,rep,(q+o)/(1024.*scale),0.).r);}
 return s/f32(n*n);}
// Ink either covers the paper or misses it. The most ink close by says how much is in the brush here, and what is missing from that is the soft last pixel of an edge.
fn wetAt(p:vec2f)->f32{let z=vec2f(textureDimensions(S));let v=clamp(p,vec2f(.5),z-.5)/z;return clamp(max(textureSampleLevel(S,rep,v,0.).r,textureSampleLevel(T,rep,v,0.).r),0.,1.);}
fn takes(m:f32,h:f32,k:f32)->f32{return smoothstep(0.,1.,(m*(1.+u.width)-k*(1.-h))/u.width);}
fn inkAt(q:vec2f)->vec4f{
 var p=q;
 if(u.creep>0.){let g=(q+u.off)/2600.;p+=(vec2f(textureSampleLevel(grain,rep,g,0.).r,textureSampleLevel(grain,rep,g+vec2f(.37,.61),0.).r)-.5)*2.*u.creep;}
 let m=wetAt(p);if(m<=0.){return vec4f(0.);}
 let k=max(u.paperK,u.grainK);var tone=m;
 if(k>0.){
  var D=m;for(var i=0;i<9;i++){D=max(D,wetAt(p+vec2f(f32(i%3)-1.,f32(i/3)-1.)));}
  let hp=textureSampleLevel(paper,rep,q/(1024.*u.paperS),0.).r;let hg=textureSampleLevel(grain,rep,(q+u.off)/(1024.*u.grainS),0.).r;
  tone=m/D*mix(D,1.,min(1.,k*4.));if(u.paperK>0.){tone*=takes(D,hp,u.paperK);}if(u.grainK>0.){tone*=takes(D,hg,u.grainK);}
 }
 if(u.sel>.5){tone*=textureLoad(Sel,vec2i(q),0).r;}
 return vec4f(tone);}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 if(u.inky>.5){return inkAt(q.xy);}
 let c=vec2i(q.xy);let s=clamp(textureLoad(S,c,0).r,0.,1.);let t=clamp(textureLoad(T,c,0).r,0.,1.);
 let m=select(s+t*(1.-s),max(s,t),u.inky>.1);if(m<=0.){return vec4f(0.);}
 var keep=1.;if(u.sel>.5){keep=textureLoad(Sel,c,0).r;}
 let k=max(u.paperK,u.grainK);var base=pow(m,1.-.55*k);if(u.inky>.1){base=mix(smoothstep(.28,.95,m),base,max(k,.4));} // with little texture to break it up, a light touch must still be faint
 return vec4f(keep*room(base*mix(1.,tooth(paper,m,q.xy,u.paperS),u.paperK)*mix(1.,tooth(grain,m,q.xy+u.off,u.grainS),u.grainK),q.xy));}
`;

export const COMMIT = FULL + `
struct Un{color:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var S:texture_2d<f32>;
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let c=clamp(textureLoad(S,vec2i(q.xy),0).r,0.,1.)*u.color.a;return vec4f(u.color.rgb*c,c);}
`;

// The same, for a stroke of several colours.
export const COMMIT_MANY = FULL + INKED + `
struct Un{color:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var S:texture_2d<f32>;
@group(0) @binding(2) var I:texture_2d<f32>;
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let c=clamp(textureLoad(S,vec2i(q.xy),0).r,0.,1.)*u.color.a;return vec4f(inked(I,q.xy)*c,c);}
`;

export const LAYER = FULL + `
@group(0) @binding(0) var<uniform> op:vec4f;
@group(0) @binding(1) var L:texture_2d<f32>;
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{return textureLoad(L,vec2i(q.xy),0)*op.x;}
`;

// Layers as filters: result = added + through * whatever is behind. Works for normal and multiply layers in any order.
export const FLAT = FULL + `
@group(0) @binding(0) var<uniform> op:vec4f;
@group(0) @binding(1) var L:texture_2d<f32>;
struct O{@location(0) c:vec4f,@location(1) t:vec4f};
@fragment fn through(@builtin(position) q:vec4f)->O{
 let a=textureLoad(L,vec2i(q.xy),0)*op.x;let t=vec4f(vec3f(1.-a.a)+a.rgb*op.y,1.-a.a);return O(t,t);}
@fragment fn added(@builtin(position) q:vec4f)->O{
 let a=textureLoad(L,vec2i(q.xy),0)*op.x;return O(vec4f(a.rgb*(1.-op.y),a.a),vec4f(0.));}
@group(0) @binding(0) var C0:texture_2d<f32>;
@group(0) @binding(1) var T0:texture_2d<f32>;
@group(0) @binding(2) var<uniform> tint:vec4f;
@fragment fn join(@builtin(position) q:vec4f)->@location(0) vec4f{ // back to one layer, exact over paper of this colour
 let c=textureLoad(C0,vec2i(q.xy),0).rgb;let t=textureLoad(T0,vec2i(q.xy),0).rgb;let m=min(t.r,min(t.g,t.b));return vec4f(c+(t-m)*tint.rgb,1.-m);}
`;

// Everything you see, and every export, goes through this one program.
// The last picture of the screen, once more.
export const AGAIN = FULL + `
@group(0) @binding(0) var T:texture_2d<f32>;
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{return textureLoad(T,vec2i(q.xy),0);}
`;
export const SHOW = FULL + INKED + `
struct Un{m:vec4f,o:vec2f,doc:vec2f,color:vec4f,paper:vec4f,desk:vec4f,
 mode:f32,layerOp:f32,relief:f32,paperS:f32,n:f32,clear:f32,scale:f32,flags:f32};
@group(0) @binding(0) var<uniform> u:Un;
@group(0) @binding(1) var sm:sampler;
@group(0) @binding(2) var rep:sampler;
@group(0) @binding(3) var B:texture_2d<f32>;
@group(0) @binding(4) var A:texture_2d<f32>;
@group(0) @binding(5) var C:texture_2d<f32>;
@group(0) @binding(6) var S:texture_2d<f32>;
@group(0) @binding(7) var P:texture_2d<f32>;
@group(0) @binding(8) var BT:texture_2d<f32>;
@group(0) @binding(9) var CT:texture_2d<f32>;
@group(0) @binding(10) var W:texture_2d<f32>;
@group(0) @binding(11) var Sel:texture_2d<f32>;
@group(0) @binding(12) var Ink:texture_2d<f32>;
fn has(b:u32)->bool{return (u32(u.flags)&b)!=0u;}
fn at(p:vec2f)->vec4f{
 let uv=p/u.doc;var a=textureSampleLevel(A,sm,uv,0.);
 if(u.mode>0.){
  let c=clamp(textureSampleLevel(S,sm,uv,0.).r,0.,1.)*u.color.a;var col=u.color.rgb;if(has(32u)){col=inked(Ink,p);}
  if(u.mode<1.5){a=vec4f(col*c,c)+a*(1.-c);}else if(u.mode>2.5){a=vec4f(col*c*a.a+a.rgb*(1.-c),a.a);}else{a*=1.-c;}
 }
 a*=u.layerOp;
 let b=textureSampleLevel(B,sm,uv,0.);var r=b.rgb;var t=vec3f(1.-b.a);
 if(has(2u)){t=textureSampleLevel(BT,sm,uv,0.).rgb;}
 if(has(1u)){let k=a.rgb+1.-a.a;r*=k;t*=k;}else{r=a.rgb+r*(1.-a.a);t*=1.-a.a;}
 let c=textureSampleLevel(C,sm,uv,0.);var k=vec3f(1.-c.a);if(has(4u)){k=textureSampleLevel(CT,sm,uv,0.).rgb;}
 r=c.rgb+r*k;t*=k;
 if(u.clear>.5){let m=min(t.r,min(t.g,t.b));return vec4f(r+t-m,1.-m);}
 let pp=p/(1024.*u.paperS);let e=1.2/1024.;
 let g=textureSampleLevel(P,rep,pp+vec2f(e,e),0.).r-textureSampleLevel(P,rep,pp-vec2f(e,e),0.).r;
 return vec4f(r+u.paper.rgb*(1.+g*.035*u.relief)*t,1.);}
// Standing water is a touch darker, with a soft glint where the surface slopes. Only on screen, never in the picture.
fn water(p:vec2f)->f32{let s=p*.5-.5;let i=vec2i(floor(s));let f=fract(s);let m=vec2i(textureDimensions(W))-1;
 return mix(mix(textureLoad(W,clamp(i,vec2i(0),m),0).r,textureLoad(W,clamp(i+vec2i(1,0),vec2i(0),m),0).r,f.x),mix(textureLoad(W,clamp(i+vec2i(0,1),vec2i(0),m),0).r,textureLoad(W,clamp(i+vec2i(1,1),vec2i(0),m),0).r,f.x),f.y);}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let N=i32(u.n);var acc=vec4f(0.);
 for(var y=0;y<N;y++){for(var x=0;x<N;x++){
  let s=q.xy+(vec2f(f32(x),f32(y))+.5)/u.n-.5;
  acc+=at(clamp(vec2f(u.m.x*s.x+u.m.y*s.y,u.m.z*s.x+u.m.w*s.y)+u.o,vec2f(.01),u.doc-.01));}}
 acc/=u.n*u.n;
 if(u.desk.a<.5){return acc;}
 let p=vec2f(u.m.x*q.x+u.m.y*q.y,u.m.z*q.x+u.m.w*q.y)+u.o;
 let d=min(min(p.x,p.y),min(u.doc.x-p.x,u.doc.y-p.y))*u.scale;
 let out=length(max(max(-p,p-u.doc),vec2f(0.)))*u.scale;
 if(has(8u)&&all(p>=vec2f(0.))&&all(p<u.doc)){let w=water(p);let s=water(p+3.)-w;let wet=smoothstep(.0,.45,w);acc=vec4f(acc.rgb*(1.-.045*wet)+vec3f(clamp(s,0.,.25)*.16),1.);}
 if(has(16u)&&out<=0.){ // the edge of the selection
  let e=.9/u.scale;let uv=p/u.doc;var lo=1.;var hi=0.;
  for(var k=0;k<4;k++){let o=vec2f(f32(k&1)*2.-1.,f32(k>>1)*2.-1.)*e;let y=p+o;var s=0.;if(all(y>=vec2f(0.))&&all(y<u.doc)){s=textureSampleLevel(Sel,sm,y/u.doc,0.).r;}lo=min(lo,s);hi=max(hi,s);}
  if(lo<.5&&hi>=.5){acc=vec4f(vec3f(step(.5,fract((q.x+q.y)/11.))),1.);}}
 let desk=u.desk.rgb*(1.-.35*exp(-out*.045));
 return vec4f(mix(desk,acc.rgb,clamp(d+.5,0.,1.)),1.);}
`;
