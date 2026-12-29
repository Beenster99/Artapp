// WebGPU programs for wet paint. See wet.js for what each field holds.
const UN = `
struct Un{sim:vec2f,tx:f32,dt:f32,paint:vec4f,water:f32,load:f32,paperK:f32,paperS:f32,
 grainK:f32,grainS:f32,off:vec2f,lift:f32,shape:f32,seed:f32,still:f32,doc:vec2f,edge:f32,pad:f32,tint:vec4f};
@group(0) @binding(0) var<uniform> u:Un;
const E=.004;
fn rnd(p:vec2f)->f32{let q=fract(p*vec2f(.1031,.1030)+u.seed);let r=q+dot(q,q.yx+33.33);return fract((r.x+r.y)*r.x*7.13);}
fn cell(t:u32,id:vec3u,n:u32)->vec2i{return vec2i(vec2u(t&255u,(t>>8u)&255u)*n+id.xy);}
`;
// The second number in A holds two things: how far the paper has been wetted (0 to 1), plus twice an edge mark.
// The mark says what kind of edge paint dries to there: 0 is no stroke yet, 1 to 251 runs from soft to strong.
const EDGE = `
fn wetted(g:f32)->f32{return g-2.*floor(g*.5);}
fn tag(g:f32)->f32{return floor(g*.5);}
fn strength(k:f32)->f32{return select((k-1.)/250.,.6,k<.5);}
fn soft(e:f32)->f32{return 1.-smoothstep(0.,.5,e);}
`;
const LIST = `@group(0) @binding(1) var<storage,read> tiles:array<u32>;`;

// Brush marks, joined by keeping the strongest, so one stroke lays one even film.
export const STAMP = UN + EDGE + `
struct D{a:vec4f,b:vec4f};
@group(0) @binding(1) var<storage,read> ds:array<D>;
@group(0) @binding(2) var grain:texture_2d<f32>;
@group(0) @binding(3) var rep:sampler;
struct V{@builtin(position) p:vec4f,@location(0) q:vec2f,@location(1) @interpolate(flat) b:vec4f,@location(2) @interpolate(flat) r:vec2f};
@vertex fn vs(@builtin(vertex_index) i:u32,@builtin(instance_index) n:u32)->V{
 let d=ds[n];let R=max(d.a.zw*.5,vec2f(.6));let q=vec2f(f32(i&1u)*2.-1.,f32(i>>1u)*2.-1.);
 let g=1.+1./R;let e=q*g*R;let c=cos(d.b.x);let s=sin(d.b.x);
 let x=d.a.xy*.5+vec2f(c*e.x-s*e.y,s*e.x+c*e.y);
 var o:V;o.p=vec4f(x.x/u.sim.x*2.-1.,1.-x.y/u.sim.y*2.,0.,1.);o.q=q*g;o.b=d.b;o.r=R;return o;}
@fragment fn fs(v:V)->@location(0) vec4f{
 // No brush edge is perfectly even: a wobble of a few pixels, different in every stroke.
 let w=textureSampleLevel(grain,rep,(v.p.xy*2.+u.off)/(1024.*3.3),0.).r-.5;
 let q=abs(v.q)*(1.+w*min(vec2f(.2),3./v.r));let box=pow(pow(q.x,5.)+pow(q.y,5.),.2);
 let d=mix(length(q),box,v.b.w);
 let hard=clamp((1.-d)/max(fwidth(d),1e-4)+.5,0.,1.);
 // A flat brush's texture is its bristles: streaks that run along the stroke.
 let s=textureSampleLevel(grain,rep,vec2f(v.q.y*v.r.y*2./(1024.*u.grainS*1.6),u.off.x/1024.),0.).r*.75
      +textureSampleLevel(grain,rep,vec2f(v.q.y*v.r.y*2./(1024.*u.grainS*6.),u.off.y/1024.),0.).r*.25;
 let bris=mix(1.,smoothstep(.1,.45,s*1.6-.8*u.grainK+.1),u.grainK*v.b.w);
 let fade=mix(1.,1.-smoothstep(.3,1.,d),soft(u.edge)); // a soft edge thins out towards the rim of the brush
 return vec4f(hard*fade*mix(1.,1.-smoothstep(0.,1.,d),v.b.z)*v.b.y*bris);}
`;
export const FADE = `
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
@fragment fn fs()->@location(0) vec4f{return vec4f(0.);}
`;

// Paper height, and a slow drift that makes spreading paint feather instead of growing in circles.
export const HEIGHT = UN + `
@group(0) @binding(1) var paper:texture_2d<f32>;
@group(0) @binding(2) var grain:texture_2d<f32>;
@group(0) @binding(3) var rep:sampler;
@group(0) @binding(4) var o:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 let p=(vec2f(id.xy)+.5)*2.;let s=1./(1024.*u.paperS);
 var h=0.;for(var k=0;k<4;k++){h+=textureSampleLevel(paper,rep,(p+vec2f(f32(k&1)-.5,f32(k>>1)-.5))*s,0.).r*.25;}
 let n=textureSampleLevel(grain,rep,p/(1024.*5.)+.37,0.).r*.5+textureSampleLevel(grain,rep,p/(1024.*2.1)+.11,0.).r*.5;
 var z=0.; // the sheet is never quite flat, so washes pool a little
 for(var k=0;k<24;k++){let t=f32(k)*2.4;let r=sqrt(f32(k)+.5)*13.;let y=p+r*vec2f(cos(t),sin(t));z+=textureSampleLevel(grain,rep,vec2f(.83*y.x-.56*y.y,.56*y.x+.83*y.y)/(1024.*13.)+.71,0.).r/24.;}
 textureStore(o,id.xy,vec4f(mix(.5,h,u.paperK),n,z,0.));}
`;

// Puts down what the brush added since the last update. Brush texture and paper texture break up
// the mark as two independent terms; paper only shows through a brush that is short of water.
export const APPLY = UN + EDGE + LIST + `
@group(0) @binding(2) var A:texture_2d<f32>;
@group(0) @binding(3) var P:texture_2d<f32>;
@group(0) @binding(4) var D:texture_2d<f32>;
@group(0) @binding(5) var M:texture_2d<f32>;
@group(0) @binding(6) var M0:texture_2d<f32>;
@group(0) @binding(7) var paper:texture_2d<f32>;
@group(0) @binding(8) var grain:texture_2d<f32>;
@group(0) @binding(9) var rep:sampler;
@group(0) @binding(10) var oA:texture_storage_2d<rg32float,write>;
@group(0) @binding(11) var oP:texture_storage_2d<rgba16float,write>;
@group(0) @binding(12) var oD:texture_storage_2d<rgba16float,write>;
@group(0) @binding(13) var G:texture_2d<f32>;
@group(0) @binding(14) var Ink:texture_2d<f32>;
fn caught(m:f32,h:f32)->f32{return smoothstep(0.,1.,(m*1.35-(1.-h))/.35);}
fn mark(m:f32,hp:f32,hg:f32)->f32{
 let thirst=1.-smoothstep(.12,.62,u.water);
 return m*mix(1.,caught(m*(1.-.42*thirst),hp),u.paperK*thirst)*mix(1.,caught(m*(1.-.66*u.grainK),hg),u.grainK*(1.-u.shape));}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 let c=cell(tiles[id.z],id,128u);if(any(c>=vec2i(u.sim))){return;}
 var a=textureLoad(A,c,0).rg;var p=textureLoad(P,c,0);var d=textureLoad(D,c,0);var k=tag(a.g);a.g=wetted(a.g);
 let m1=textureLoad(M,c,0).r;let m0=textureLoad(M0,c,0).r;
 if(m1>m0){
  let x=(vec2f(c)+.5)*2.;
  let hp=textureSampleLevel(paper,rep,x/(1024.*u.paperS),0.).r;let hg=textureSampleLevel(grain,rep,(x+u.off)/(1024.*u.grainS*1.7),0.).r;
  let gate=textureLoad(G,c,0).r;let T=gate*mark(m1,hp,hg);let t=max(T-gate*mark(m0,hp,hg),0.);
  if(u.lift>0.){ // a thirsty brush takes up paint and water
   let left=1.-t*.93*u.lift;p*=left;d*=left;a.r*=1.-.97*t;
  }else{
   let stir=t*(.18+.3*u.water+.35*(1.-step(1e-5,u.load)))*smoothstep(0.,.3,a.g);     // wet bristles loosen what is there
   let take=1.-.24*t*step(1e-5,u.load);                   // and carry a little of it away
   p=(p+d*stir)*take;d=d*(1.-stir)*take;
   var paint=u.paint;let own=textureLoad(Ink,min(c,vec2i(textureDimensions(Ink))-1),0); // a stroke of several colours
   if(own.a>.5){let k=-log(max(own.rgb,vec3f(.018)));paint=vec4f(k,(k.r+k.g+k.b)/3.*u.pad);}
   p+=paint*u.load*t;
   let full=select(1.25,2.6,u.load<=0.)*u.water+.05;           // clean water goes on as a full drop
   a.r+=t*select(1.,2.4,u.load<=0.)*u.water*max(0.,1.-a.r/full);
   a.g=max(a.g,clamp(T*1.45,0.,1.));
   // Each stroke leaves its own kind of edge where it lands. Clean water leaves the paint's as it was.
   if(u.load>0.&&t>0.){let mine=1.+u.edge*250.;k=round(select(mix(k,mine,smoothstep(0.,.5,T)),mine,k<.5));}
  }
 }
 textureStore(oA,c,vec4f(a.r,a.g+2.*k,0.,0.));textureStore(oP,c,p);textureStore(oD,c,d);}
`;

// Water runs from deep to shallow and takes paint with it. Dry paper holds an edge until the water is deep
// enough to break over it; paper that is already wet lets it straight in. Water dries fastest at a dry edge,
// so paint is drawn out there and leaves a dark rim. A fresh drop pushes settling paint outwards into a bloom.
export const FLOW = UN + EDGE + LIST + `
@group(0) @binding(2) var<storage,read> on:array<u32>;
@group(0) @binding(3) var A:texture_2d<f32>;
@group(0) @binding(4) var P:texture_2d<f32>;
@group(0) @binding(5) var H:texture_2d<f32>;
@group(0) @binding(6) var oA:texture_storage_2d<rg32float,write>;
@group(0) @binding(7) var oP:texture_storage_2d<rgba16float,write>;
@group(0) @binding(8) var G:texture_2d<f32>;
// How freely water w crosses into a cell of height h that has been wetted this much and holds this much water.
fn open(w:f32,h:f32,damp:f32,there:f32)->f32{
 let soak=.03+.16*h;let burst=.88+.30*h;
 return max(smoothstep(.1,.95,damp)*max(smoothstep(soak,soak+.05,w),step(E,there)),smoothstep(burst,burst+.1,w));}
// How much faster water dries at a dry edge: not at all for a soft edge, 1 at the middle setting.
fn pull(e:f32)->f32{let x=min(e/.6,1.);return x*x*x;}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 let tile=tiles[id.z];let c=cell(tile,id,128u);if(any(c>=vec2i(u.sim))){return;}
 var a=textureLoad(A,c,0).rg;var mark=tag(a.g);let bare=mark<.5;a.g=wetted(a.g);var most=0.;let p=textureLoad(P,c,0);let w=a.r;let h=textureLoad(H,c,0).rgb;
 var nw=w;var np=p;var dry=0.;var moved=false;let ci=p/max(w,1e-3);let gc=textureLoad(G,c,0).r;
 for(var k=0;k<4;k++){
  var o=vec2i(1,0);if(k==1){o=vec2i(-1,0);}if(k==2){o=vec2i(0,1);}if(k==3){o=vec2i(0,-1);}
  let n=c+o;if(any(n<vec2i(0))||any(n>=vec2i(u.sim))){continue;}
  var b=textureLoad(A,n,0).rg;let from_=tag(b.g);b.g=wetted(b.g);
  let far=c+o*3;var fw=b.g;if(all(far>=vec2i(0))&&all(far<vec2i(u.sim))){fw=.5*b.g+.5*wetted(textureLoad(A,far,0).g);}
  dry+=.25*(1.-smoothstep(.2,.9,fw))+.045*(1.-smoothstep(E,.03,b.r));
  if(w<E&&b.r<E){continue;}
  let t=n>>vec2u(7u);if(on[u32(t.y)*u32(u.tx)+u32(t.x)]==0u){continue;}
  let g=textureLoad(H,n,0).rgb;let q=textureLoad(P,n,0);
  var f=clamp(((w+.02*h.x+.26*h.z)-(b.r+.02*g.x+.26*g.z))*.2,-b.r*.1,w*.1);
  if(f>0.){f*=open(w,g.x,b.g,b.r);}else{f*=open(b.r,h.x,a.g,w);}
  let gate=min(gc,textureLoad(G,n,0).r);f*=gate;if(bare&&f<most&&from_>.5){most=f;mark=from_;} // water reaching new paper brings its stroke's edge along; paint stays inside the selection
  let cn=q/max(b.r,1e-3);
  let feather=.25+1.5*smoothstep(.25,.75,.5*(h.y+g.y));
  let mix_=gate*.105*feather*min(min(w,b.r),1.);
  nw-=f;np-=select(cn,ci,f>0.)*f+mix_*(ci-cn);moved=true;
 }
 let damp=max(a.g,smoothstep(.1,.75,nw));
 nw=max(nw-u.dt*.17*(1.+13.*pull(strength(mark))*dry*(.4+1.2*h.z)),0.);if(nw<E*.5||(tile>>16u)==1u){nw=0.;}
 if(moved){np=max(np*(1.+(rnd(vec2f(c))-.5)*.0009),vec4f(0.));}
 textureStore(oA,c,vec4f(nw,damp+2.*mark,0.,0.));textureStore(oP,c,np);}
`;

// Paint sinks out of the water onto the paper, faster in the hollows if it granulates, and lifts again slowly while covered.
export const SETTLE = UN + EDGE + LIST + `
@group(0) @binding(2) var A:texture_2d<f32>;
@group(0) @binding(3) var P:texture_2d<f32>;
@group(0) @binding(4) var D:texture_2d<f32>;
@group(0) @binding(5) var H:texture_2d<f32>;
@group(0) @binding(6) var oP:texture_storage_2d<rgba16float,write>;
@group(0) @binding(7) var oD:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 let tile=tiles[id.z];let c=cell(tile,id,128u);if(any(c>=vec2i(u.sim))){return;}
 let a=textureLoad(A,c,0).rg;let w=a.r;var p=textureLoad(P,c,0);var d=textureLoad(D,c,0);
 if(w>0.||any(p>vec4f(0.))){
  let v=1.-textureLoad(H,c,0).r;let g=clamp(p.a/(p.r+p.g+p.b+1e-4)*3.,0.,1.);let dt=u.dt*2.;
  let k=.22*mix(1.,.6+1.2*v*v,g)+5.*(1.-smoothstep(E,.09,w));
  let down=select(1.-exp(-dt*k),1.,(tile>>16u)==1u||w<=0.);
  let up=(1.-exp(-dt*.32*smoothstep(.12,.8,w)))*(1.-f32((tile>>16u)==1u));
 let strong=max(0.,strength(tag(a.g))-.6)/.4;var rim=1.;
  if(strong>.001){ // above the middle setting, paint settles more thickly in the last few cells before dry paper
   var b=0.;for(var i=0;i<12;i++){let t=f32(i)*2.4;let n=c+vec2i(round(vec2f(cos(t),sin(t))*(1.5+f32(i)*.32)));if(all(n>=vec2i(0))&&all(n<vec2i(u.sim))){b+=1.-wetted(textureLoad(A,n,0).g);}}
   rim=1.+2.*strong*smoothstep(.04,.6,b/12.);}
  let sink=p*down;let rise=d*up;let r=1.+(rnd(vec2f(c)+7.)-.5)*.0009;
  p=max((p-sink+rise/rim)*r,vec4f(0.));d=max((d+sink*rim-rise)*r,vec4f(0.));if(down>=1.){p=vec4f(0.);}
 }
 textureStore(oP,c,p);textureStore(oD,c,d);}
`;

// The layer as you see it, at full resolution. Paint filters the light coming off whatever is under it.
// The half-size edge is sharpened against the full-size paper, so it stays crisp.
export const VIEW = UN + EDGE + LIST + `
@group(0) @binding(2) var L:texture_2d<f32>;
@group(0) @binding(3) var A:texture_2d<f32>;
@group(0) @binding(4) var P:texture_2d<f32>;
@group(0) @binding(5) var D:texture_2d<f32>;
@group(0) @binding(6) var paper:texture_2d<f32>;
@group(0) @binding(7) var rep:sampler;
@group(0) @binding(8) var sm:sampler;
@group(0) @binding(9) var o:texture_storage_2d<rgba16float,write>;
fn at(i:vec2i)->vec2f{let g=textureLoad(A,clamp(i,vec2i(0),vec2i(u.sim)-1),0).g;let w=wetted(g);return vec2f(w,w*soft(strength(tag(g))));}
fn cov(p:vec2f)->vec2f{ // how far wetted, and how soft the edge is
 let s=p-.5;let i=vec2i(floor(s));let f=fract(s);
 let r=mix(mix(at(i),at(i+vec2i(1,0)),f.x),mix(at(i+vec2i(0,1)),at(i+vec2i(1,1)),f.x),f.y);return vec2f(r.x,r.y/max(r.x,1e-4));}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 let c=cell(tiles[id.z],id,256u);if(any(c>=vec2i(u.doc))){return;}
 let l=textureLoad(L,c,0);let x=vec2f(c)+.5;let s=x*.5;
 let cv=cov(s);let wet=cv.x;if(wet<.002||(wet<.02&&cv.y<=0.)){textureStore(o,c,l);return;}
 let uv=s/u.sim;let sum=textureSampleLevel(P,sm,uv,0.)+textureSampleLevel(D,sm,uv,0.);
 let h=textureSampleLevel(paper,rep,x/(1024.*u.paperS),0.).r-.5;
 let edge=clamp((wet-.5+h*.2*u.paperK)*1.9+.5,0.,1.);
 let g=clamp(sum.a/(sum.r+sum.g+sum.b+1e-4)*3.,0.,1.);
 let k=sum.rgb*mix(edge/max(wet,.15),1.,cv.y)*max(0.,1.-h*u.paperK*mix(.03,1.15,g));
 if(all(k<vec3f(.0004))){textureStore(o,c,l);return;}
 let T=exp(-k);let m=min(T.r,min(T.g,T.b));
 textureStore(o,c,vec4f(l.rgb*T+(1.-l.a)*(T-m)*u.tint.rgb,1.-(1.-l.a)*m));}
`;

export const PACK = UN + EDGE + LIST + `
@group(0) @binding(2) var A:texture_2d<f32>;
@group(0) @binding(3) var P:texture_2d<f32>;
@group(0) @binding(4) var D:texture_2d<f32>;
@group(0) @binding(5) var o:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 let c=cell(tiles[id.z],id,128u);if(any(c>=vec2i(u.sim))){return;}
 let q=vec2i(id.xy)+vec2i(0,i32(id.z)*128);
 textureStore(o,q,textureLoad(P,c,0)+textureLoad(D,c,0));let a=textureLoad(A,c,0).g;textureStore(o,q+vec2i(128,0),vec4f(wetted(a),select(tag(a),-1.,tag(a)<.5&&a>0.),0.,0.));}
`;

// Where paint may go: inside the selection, and with Paint Inside, only where the layer already has paint.
export const GATE = `
@group(0) @binding(0) var<uniform> u:vec4f;
@group(0) @binding(1) var S:texture_2d<f32>;
@group(0) @binding(2) var L:texture_2d<f32>;
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
@fragment fn fs(@builtin(position) q:vec4f)->@location(0) vec4f{
 let c=vec2i(q.xy)*2;var g=0.;
 for(var k=0;k<4;k++){let p=min(c+vec2i(k&1,k>>1),vec2i(u.zw)-1);var a=1.;if(u.x>.5){a=textureLoad(S,p,0).r;}if(u.y>.5){a*=textureLoad(L,p,0).a;}g+=a*.25;}
 return vec4f(g);}
`;
