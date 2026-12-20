// The hero's field, live. The still pictures (mind-*.webp, tiny-*.webp) are one frame of this: the same strands, drawn here
// every frame so they flow round the capsule, pass in front of it and behind it, and lean a little toward the pointer.
// Every strand is worked out on the graphics card from a fixed list of numbers, so the still and the live picture agree.
// It does not start with reduced motion, with Save-Data or without WebGL, and it steps down, then goes back to the still,
// if frames run slow. Nothing is stored and nothing is fetched.

// What both programs share: the family of curves, the tilted view of it, and how a strand is lit.
// A strand is one closed curve wound twice round the tube of a ring: a runs along it, b says which strand it is.
const FIELD_VS=`
precision highp float;
attribute vec4 aA,aB,aC;
uniform float uT;
uniform vec4 uCam,uView,uCap,uTone;
uniform vec2 uFocus;
uniform vec3 uGain;
uniform vec3 uPal[4],uThr,uHot;
const float TAU=6.28318530718;
varying vec4 vCol;
varying float vD;
vec3 ring(float a,float b,float s,float g,float ph,float sd){
  float p=a+.17*sin(3.*a+2.*b)+.11*cos(2.*a-3.*b),w=2.*p+3.*b;
  float r=222.*g+s*(66.*cos(w)+23.*sin(3.*p-b)+18.*sin(p+2.*b))+(sd-.5)*16.;
  float z=s*(102.*sin(w)+25.*cos(3.*p-b))+(fract(sd*7.31)-.5)*20.;
  float th=p+.42*sin(b)+ph;
  return vec3(r*cos(th),r*sin(th),z);
}
vec3 view(vec3 P){
  float d=P.y*uView.y+P.z*uView.x;
  return vec3(P.x*uView.z+d*uView.w,P.y*uView.x-P.z*uView.y,d*uView.z-P.x*uView.w);
}
vec2 place(vec3 v){return vec2(440.+v.x*.9+v.y*.59,400.+v.y*.9-v.x*.59);}
float pocket(vec2 s){
  vec2 pa=s-vec2(400.6,451.8)-uCap.xy,ba=vec2(79.9,-108.4);
  return length(pa-ba*clamp(dot(pa,ba)/dot(ba,ba),0.,1.))-63.;
}
// How near the eye a point is (0 far, 1 near), and how much of the crest of light is on it. The crest goes round the ring,
// so every strand it meets brightens with the others.
vec2 lit(float d,float ang,float own){
  float da=mod(ang-uCap.z+3.14159265,TAU)-3.14159265;
  return vec2(clamp(d/170.,-1.,1.)*.5+.5,exp(-da*da*2.6)*(1.-own));
}
vec4 shade(float hue,vec3 thr,vec2 L,float d,vec2 s,float a,float own){
  vec3 c=hue<thr.x?uPal[0]:hue<thr.y?uPal[1]:hue<thr.z?uPal[2]:uPal[3];
  c=mix(c*mix(uTone.x,1.,L.x),uHot,L.y*uTone.z);
  a*=mix(uTone.y,1.,L.x)*(1.+L.y*uTone.w);
  a*=uGain.x*mix(mix(mix(.22,.06,smoothstep(24.,-30.,d)),1.,smoothstep(-6.,50.,pocket(s))),1.,own);
  vec2 q=abs(vec2(s.x/440.-1.,1.-s.y/400.));
  return vec4(c,min(a*(1.-smoothstep(.86,.99,max(q.x,q.y))),1.));
}`;
// A strand as a ribbon: two edges pushed apart on the screen, a touch wider than the line so its edge can be soft.
// The few strands wound round the capsule itself (aA.w is 1) follow the capsule's own coils, lift off it and fade into the ring.
const FIELD_RIBBON=FIELD_VS+`
varying vec3 vLine;
void at(float u,out vec2 s,out float d,out float ang){
  if(aA.w<.5){
    vec3 P=ring(TAU*u,TAU*(aA.x+uT*.0075*aC.y),aB.x,aB.y,aC.z,aC.w);
    vec3 v=view(P);
    s=place(v);d=v.z;ang=atan(P.y,P.x);
  }else{
    float ph=TAU*(aA.x+aB.x*u)+uT*.12,rho=63.*(1.05+aB.y*pow(u,1.7))*(1.+.1*sin(2.*ph+aC.w*TAU)),l=aC.y+aC.z*u;
    s=vec2(440.5,397.6)+uCap.xy+vec2(.593,-.804)*(l*.968-rho*sin(ph)*.25)+vec2(.804,.593)*rho*cos(ph);
    d=l*.25+rho*sin(ph)*.968;ang=0.;
  }
}
void main(){
  float u=aA.y,k=uCam.z,d,d1,ang,ang1;
  vec2 s,s1;
  at(u,s,d,ang);at(u+.005,s1,d1,ang1);
  vec2 t=s1-s;t/=max(length(t),1e-5);
  float own=step(.5,aA.w);
  vec2 L=lit(d,ang,own);
  float blur=max(0.,abs(d-uFocus.x)-50.)*uFocus.y*k*(1.-own);
  float w=aB.z*k*uGain.y*mix(.78,1.25,L.x)*(1.+.3*L.y),wp=max(w,uCam.w),hw=.5*wp+blur+1.;
  float a=aB.w*(w/wp)*wp/(wp+1.6*blur);
  a*=mix(1.,smoothstep(0.,.05,u)*(1.-smoothstep(.45,1.,u)),own);
  vCol=shade(aC.x,uThr,L,d,s,a,own);
  vLine=vec3(aA.z*hw,.5*wp,blur);
  vD=d;
  vec2 p=s+vec2(-t.y,t.x)*aA.z*hw/k;
  gl_Position=vec4(p.x/440.-1.,1.-p.y/400.,0.,1.);
}`;
// Dust, beads and glints (aA.z is 0, 1 or 2): each rides a strand, a little off it. Out of focus a point grows and fades.
// A point is never drawn over the capsule: in front of it, a bead would read as a mark on it.
const FIELD_POINT=FIELD_VS+`
varying vec3 vP;
void main(){
  float kind=aA.z,k=uCam.z;
  vec3 P=ring(TAU*(aA.y+uT*aC.x),TAU*(aA.x+uT*.0075),aB.x,aB.y,0.,aC.z);
  P+=(vec3(aC.z,aC.w,fract(aC.z*57.3+aC.w*13.7))-.5)*(kind<.5?30.:kind<1.5?6.:80.);
  vec3 v=view(P);
  vec2 s=place(v),L=lit(v.z,atan(P.y,P.x),0.);
  float size=aA.w*k*mix(.8,1.2,L.x),a=aB.z,ps;
  float blur=max(0.,abs(v.z-uFocus.x)-40.)*uFocus.y*k*(1.-.7*uGain.z);
  if(kind<.5){
    ps=max(size+3.*blur,1.2);
    a*=pow(size/ps,1.5);
    vP=vec3(0.,clamp(2.5/ps+3.*blur/max(ps,1.),0.,1.),0.);
  }else if(kind<1.5){
    size*=1.+.35*L.y;
    ps=size*2.4+6.*blur;
    a*=pow(size*2.4/ps,1.2);
    vP=vec3(1.,size/ps,clamp(.2+3.*blur/size,0.,1.));
  }else{
    ps=size;
    a*=.35+.65*(.5+.5*sin(uT*(.5+aC.y*1.1)+aC.y*40.));
    vP=vec3(2.,0.,0.);
  }
  vCol=shade(kind>1.5&&uGain.z>.5?.1:aB.w,vec3(.25,.5,.75),L,v.z,s,a,0.);
  vD=v.z;
  gl_Position=vec4(s.x/440.-1.,1.-s.y/400.,0.,1.);
  gl_PointSize=min(ps+1.,62.);
}`;
// The capsule is a picture under this canvas. What is behind it is left out where the picture is, and what is in front is drawn
// over it: that is all that puts the capsule inside the field. uRes.y picks what to keep: 0 the live picture,
// 1 every strand (the still, which lies behind the capsule), 2 only what passes in front of the capsule.
const FIELD_FS=`
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uMask;
uniform vec4 uBox,uTurn;
uniform vec3 uRes;
varying vec4 vCol;
varying float vD;
float keep(float front){
  vec2 q=vec2(gl_FragCoord.x,uRes.x-gl_FragCoord.y)-uBox.xy-.5*uBox.zw-uTurn.xy;
  vec2 uv=vec2(q.x*uTurn.z+q.y*uTurn.w,q.y*uTurn.z-q.x*uTurn.w)/uBox.zw+.5;
  float m=uv.x>0.&&uv.x<1.&&uv.y>0.&&uv.y<1.?texture2D(uMask,uv).a:0.;
  return uRes.y<.5?mix(1.-m,1.,front):uRes.y<1.5?1.:front*m;
}`;
const FIELD_RIBBON_FS=FIELD_FS+`
varying vec3 vLine;
void main(){
  float a=vCol.a*(1.-smoothstep(vLine.y-.5-vLine.z,vLine.y+.5+vLine.z,abs(vLine.x)))*keep(smoothstep(-.8,.8,vD));
  gl_FragColor=vec4(vCol.rgb*a,a);
}`;
// A glint is a four-pointed star; a bead is a disc with a glow round it (uRes.z, none on the light theme); dust is a soft dot.
const FIELD_POINT_FS=FIELD_FS+`
varying vec3 vP;
void main(){
  vec2 p=gl_PointCoord*2.-1.,q=abs(p);
  float r=length(p),a;
  if(vP.x>1.5)a=min(1.,exp(-r*r*22.)+.9*(exp(-q.y*11.)*pow(max(0.,1.-q.x),2.)+exp(-q.x*11.)*pow(max(0.,1.-q.y),2.)));
  else if(vP.x>.5)a=min(1.,1.-smoothstep(vP.y*(1.-vP.z),vP.y*(1.+vP.z)+.03,r)+uRes.z*pow(max(0.,1.-r),2.2));
  else a=1.-smoothstep(1.-vP.y,1.,r);
  a*=vCol.a*keep(0.);
  gl_FragColor=vec4(vCol.rgb*a,a);
}`;

// The two looks. Entry 0 of a palette is Signal and entry 3 the neutral (paper on dark, ink on light): points name theirs by number.
// tone: how much colour and strength a far strand keeps, how far the crest turns a strand to the hot colour, how much stronger it makes it.
// gain: the strength and the width of every strand, and whether points are drawn plain. Ink on paper carries further than light on dark,
// so the light look is drawn lighter, its beads keep sharp and its glints are all Signal.
const FIELD_LOOK={
  dark:{pal:[1,.251,.098, 1,.4,.2, 1,.72,.58, .957,.957,.945],thr:[.46,.7,.84],hot:[1,.68,.5],tone:[.7,.55,.5,.8],gain:[1,1,0],glow:.3},
  light:{pal:[1,.251,.098, .769,.169,.031, .353,.361,.329, .071,.075,.067],thr:[.42,.5,.62],hot:[1,.251,.098],tone:[1,.3,.5,.3],gain:[.82,.94,1],glow:0},
};

// The numbers every strand and point is drawn from. The same seed gives the same field, so the still stays true to it.
// Twelve numbers a corner: aA, aB, aC as the shaders read them.
function fieldData(){
  let seed=20261220;
  const R=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
  const N=168,PER=2*(N+1)+2,WOUND=4,STRANDS=300;
  const rib=new Float32Array((WOUND+STRANDS)*PER*12);
  let o=0;
  const corner=(a0,u,side,a3,B,C)=>{rib[o++]=a0;rib[o++]=u;rib[o++]=side;rib[o++]=a3;for(const x of B)rib[o++]=x;for(const x of C)rib[o++]=x};
  // One ribbon: its two edges step by step, joined to the next ribbon by a repeated corner at each end.
  const ribbon=(a0,a3,B,C)=>{
    corner(a0,0,-1,a3,B,C);
    for(let k=0;k<=N;k++){corner(a0,k/N,-1,a3,B,C);corner(a0,k/N,1,a3,B,C)}
    corner(a0,1,1,a3,B,C);
  };
  // Round the capsule: where it starts, its turns, how far it opens out; width, strength; colour, where along the capsule, its pitch.
  // One that crosses the red half is the neutral and one that crosses the pale half is Signal, so each shows against what it crosses.
  for(let i=0;i<WOUND;i++){const l=-58+116*(i+R())/WOUND;ribbon((i+R())/WOUND,1,[1.1+1.1*R(),1.1+1.6*R(),1.1+.6*R(),.7+.3*R()],[l>0?.95:.1,l,(R()-.5)*60,R()])}
  for(let i=0;i<STRANDS;i++){
    const pick=R();
    let s,g,w,al;
    if(pick<.68){s=.62+.6*R();g=.94+.12*R();w=.9+1*R();al=.3+.7*R()**1.5}       // the body of the ring
    else if(pick<.84){s=.15+.5*R();g=.9+.2*R();w=.8+.7*R();al=.25+.45*R()}     // inside its tube
    else{s=1.3+.65*R();g=.96+.1*R();w=.55+.45*R();al=.14+.28*R()}              // wide loops beyond it
    if(R()<.07){w*=1.6;al=Math.min(1,al+.3)}                                    // a few heavier strands
    ribbon(R(),0,[s,g,w,al],[R(),.65+.7*R(),(R()-.5)*.12,R()]);
  }
  const GLINTS=22,BEADS=140,DUST=9000,pts=new Float32Array((GLINTS+BEADS+DUST)*12);
  o=0;
  const point=(...v)=>{for(const x of v)pts[o++]=x};
  // Which strand, where along it, kind, size; tube, ring, strength, colour; speed along the strand, twinkle, two numbers for its offset.
  for(let i=0;i<GLINTS;i++)point(R(),R(),2,22+22*R(), .5+1.5*R(),.85+.4*R(),.7+.3*R(),R()<.42?.1:.9, .002+.004*R(),R(),R(),R());
  for(let i=0;i<BEADS;i++)point(R(),R(),1,2.6+3.4*R()**2, .7+.55*R(),.95+.1*R(),.8+.2*R(),R()<.4?.1:.9, .02+.03*R(),R(),R(),R());
  for(let i=0;i<DUST;i++){const c=R();point(R(),R(),0,.9+1.5*R()**2, .15+1.4*R(),.9+.2*R(),.3+.6*R(),c<.3?.1:c<.55?.6:.9, .006+.012*R(),R(),R(),R())}
  return {rib,pts,per:PER,wound:WOUND,strands:STRANDS,keepPts:GLINTS+BEADS,dust:DUST};
}

// The renderer for one canvas, with the capsule's picture as its mask. Null where WebGL is missing or the browser says it would be slow.
function makeField(canvas,core){
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false,stencil:false,powerPreference:'low-power',failIfMajorPerformanceCaveat:true});
  if(!gl)return null;
  // A shader the browser will not take leaves no context behind: it is given back before the error goes on.
  try{return fieldOn(gl,canvas,core)}
  catch(e){const x=gl.getExtension('WEBGL_lose_context');if(x)x.loseContext();throw e}
}
function fieldOn(gl,canvas,core){
  const program=(vs,fs)=>{
    const p=gl.createProgram();
    for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
      const s=gl.createShader(type);
      gl.shaderSource(s,src);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('field shader: '+gl.getShaderInfoLog(s));
      gl.attachShader(p,s);
    }
    ['aA','aB','aC'].forEach((n,i)=>gl.bindAttribLocation(p,i,n));
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('field program: '+gl.getProgramInfoLog(p));
    const u={};
    for(const n of ['uT','uCam','uView','uCap','uTone','uFocus','uGain','uPal','uThr','uHot','uMask','uBox','uTurn','uRes'])u[n]=gl.getUniformLocation(p,n);
    return {p,u};
  };
  const data=fieldData();
  const ribbons=program(FIELD_RIBBON,FIELD_RIBBON_FS),points=program(FIELD_POINT,FIELD_POINT_FS);
  const buffer=d=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,d,gl.STATIC_DRAW);return b};
  const ribBuf=buffer(data.rib),ptBuf=buffer(data.pts);
  data.rib=data.pts=null;
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,core);
  for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0,0,0,0);
  for(let i=0;i<3;i++)gl.enableVertexAttribArray(i);
  let box=[0,0,1,1];
  return {
    gl,
    // The canvas in device pixels, and where the capsule's picture lies in it (left, top, width, height).
    size(w,h,b){canvas.width=w;canvas.height=h;box=b;gl.viewport(0,0,w,h)},
    // s: seconds since the still, the view's tilt and yaw, the theme, the capsule's shift in units and its turn,
    // what to keep (see the fragment shader), and how much of the field to draw when frames run slow.
    draw(s){
      const look=FIELD_LOOK[s.light?'light':'dark'],k=canvas.width/880,part=s.part||1;
      gl.clear(gl.COLOR_BUFFER_BIT);
      for(const [pr,buf] of [[ribbons,ribBuf],[points,ptBuf]]){
        const u=pr.u;
        gl.useProgram(pr.p);
        gl.bindBuffer(gl.ARRAY_BUFFER,buf);
        for(let i=0;i<3;i++)gl.vertexAttribPointer(i,4,gl.FLOAT,false,48,16*i);
        gl.uniform1f(u.uT,s.t);
        gl.uniform4f(u.uCam,0,0,k,1);
        gl.uniform4f(u.uView,Math.cos(s.tilt),Math.sin(s.tilt),Math.cos(s.yaw),Math.sin(s.yaw));
        gl.uniform4f(u.uCap,s.cap[0],s.cap[1],4.5+s.t*.62,0);
        gl.uniform4fv(u.uTone,look.tone);
        gl.uniform2f(u.uFocus,30,.014);
        gl.uniform3fv(u.uGain,look.gain);
        gl.uniform3fv(u.uPal,look.pal);
        gl.uniform3fv(u.uThr,look.thr);
        gl.uniform3fv(u.uHot,look.hot);
        gl.uniform1i(u.uMask,0);
        gl.uniform4fv(u.uBox,box);
        gl.uniform4f(u.uTurn,s.cap[0]*k,s.cap[1]*k,Math.cos(s.cap[2]),Math.sin(s.cap[2]));
        gl.uniform3f(u.uRes,canvas.height,s.mode||0,look.glow);
        if(pr===ribbons){
          // The ring first, then the strands wound round the capsule, which lie nearest the eye.
          gl.drawArrays(gl.TRIANGLE_STRIP,data.wound*data.per,Math.floor(data.strands*part)*data.per);
          gl.drawArrays(gl.TRIANGLE_STRIP,0,data.wound*data.per);
        }else gl.drawArrays(gl.POINTS,0,data.keepPts+Math.floor(data.dust*part));
      }
    },
  };
}

// The page's part: start once the page has loaded, follow the theme and the pointer, and rest whenever the hero is out of sight.
{
  const field=$('.field'),canvas=field&&$('.strands',field),core=field&&$('.core',field),root=document.documentElement;
  const still=matchMedia('(prefers-reduced-motion: reduce)'),dark=matchMedia('(prefers-color-scheme: dark)');
  const saving=navigator.connection&&navigator.connection.saveData;
  if(canvas&&core&&!still.matches&&!saving){
    let F=null,off=null,raf=0,prev=0,drawn=0,drew=false,moved=0,age=0,t=0,seen=true,dead=false,level=0,strikes=0,scale=1,slow=1,room=1,ratio=0,count=0,spent=0,was='';
    let state={t:0,tilt:.38,yaw:0,light:false,cap:[0,0,0]};
    const aim={x:0,y:0},lean={x:0,y:0};
    const light=()=>(root.dataset.theme||(dark.matches?'dark':'light'))==='light';
    // Canvas pixels to a CSS pixel: the screen's own, two at most, fewer when frames run slow. It changes with the screen and the zoom.
    const dense=()=>Math.min(devicePixelRatio||1,2)*scale;
    const size=()=>{
      const w=field.clientWidth,h=field.clientHeight;
      if(!w||!h)return;
      const k=dense(),now=[w,h,k].join();
      if(now===was)return;
      was=now;ratio=k;
      // A small field is drawn with fewer strands, or they close up into a ball.
      room=Math.max(.5,Math.min(1,.5+.5*(w-340)/280));
      state.part=room*slow;
      // A canvas is cleared when its size changes, so it is drawn again at once.
      F.size(Math.round(w*k),Math.round(h*k),[core.offsetLeft*k,core.offsetTop*k,core.offsetWidth*k,core.offsetHeight*k]);
      F.draw(state);
    };
    // Back to the still: the canvas fades out over it, and then gives its memory back.
    const drop=()=>{const x=F.gl.getExtension('WEBGL_lose_context');if(x&&!F.gl.isContextLost())x.loseContext()};
    const halt=()=>{dead=true;cancelAnimationFrame(raf);raf=0;if(off){off();off=null}field.classList.remove('flowing');core.style.transform='';setTimeout(drop,900)};
    // How long one frame takes on this machine, in milliseconds: drawn once to warm up, then once more and waited for.
    const cost=()=>{
      const gl=F.gl,px=new Uint8Array(4),wait=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
      F.draw(state);wait();
      const t0=performance.now();
      F.draw(state);wait();
      return performance.now()-t0;
    };
    const frame=now=>{
      raf=requestAnimationFrame(frame);
      const real=now-prev;
      prev=now;
      // Frames that run slow, two spells running, step it down: a coarser canvas, then fewer strands, then the still.
      if(drew&&age>1.2&&real<200){
        spent+=real;
        if(++count===40){
          strikes=spent/count>26?strikes+1:0;
          if(strikes===2){
            strikes=0;level++;
            if(level===1&&(devicePixelRatio||1)>1.2){scale=.7;size()}
            else if(level<3){level=2;slow=.6}
            else return halt();
          }
          count=spent=0;
        }
      }
      // Sixty frames a second are plenty, and thirty while only the flow moves: a faster screen is not drawn to for nothing.
      const calm=now-moved>1600&&Math.abs(aim.x-lean.x)+Math.abs(aim.y-lean.y)<.004;
      drew=now-drawn>(calm?30:13);
      if(!drew)return;
      const dt=Math.min(.05,(now-drawn)/1000);
      drawn=now;
      // The still starts to move gently, and the view leans toward the pointer.
      age+=dt;
      const go=Math.min(1,age/2.4);
      t+=dt*go*go*(3-2*go);
      lean.x+=(aim.x-lean.x)*Math.min(1,dt*3);
      lean.y+=(aim.y-lean.y)*Math.min(1,dt*3);
      if(dense()!==ratio)size();
      const kc=field.clientWidth/880;
      const cap=[2.4*Math.sin(t*.47)-lean.x*5,3.6*Math.sin(t*.36)-lean.y*4,.014*Math.sin(t*.29)];
      core.style.transform=`translate(${(cap[0]*kc).toFixed(2)}px,${(cap[1]*kc).toFixed(2)}px) rotate(${cap[2].toFixed(4)}rad)`;
      state={t,tilt:.38+.03*Math.sin(t*.21)+lean.y*.1,yaw:.04*Math.sin(t*.16)+lean.x*.12,light:light(),cap,part:room*slow};
      F.draw(state);
    };
    const run=()=>{
      const on=seen&&!document.hidden&&!dead;
      if(on&&!raf){prev=drawn=performance.now();drew=false;count=spent=0;raf=requestAnimationFrame(frame)}
      else if(!on&&raf){cancelAnimationFrame(raf);raf=0}
    };
    const start=()=>{
      if(F||dead||still.matches)return;
      try{F=makeField(canvas,core)}catch(e){console.warn(e.message)}
      if(!F){dead=true;return}
      state.light=light();
      size();
      // A machine that needs long for one frame gets a coarser canvas and fewer strands, and one that still needs long keeps the still.
      if(cost()>9){
        scale=(devicePixelRatio||1)>1.2?.7:1;slow=.6;level=2;was='';
        size();
        if(cost()>9){dead=true;drop();return}
      }
      field.classList.add('flowing');
      const resized=new ResizeObserver(size),sight=new IntersectionObserver(es=>{seen=es[es.length-1].isIntersecting;run()});
      const point=e=>{
        if(e.pointerType==='touch'||!raf)return;
        const r=field.getBoundingClientRect();
        moved=e.timeStamp;
        aim.x=Math.max(-1,Math.min(1,(e.clientX-r.left-r.width/2)/innerWidth*2));
        aim.y=Math.max(-1,Math.min(1,(e.clientY-r.top-r.height/2)/innerHeight*2));
      },leave=()=>{aim.x=aim.y=0};
      resized.observe(field);sight.observe(field);
      document.addEventListener('visibilitychange',run);
      canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();halt()});
      if(still.addEventListener)still.addEventListener('change',()=>{if(still.matches)halt()});
      addEventListener('pointermove',point,{passive:true});
      root.addEventListener('pointerleave',leave);
      // Once the still is back for good, nothing is left watching the hero.
      off=()=>{
        resized.disconnect();sight.disconnect();
        document.removeEventListener('visibilitychange',run);
        removeEventListener('pointermove',point,{passive:true});
        root.removeEventListener('pointerleave',leave);
      };
      run();
    };
    // After the page has loaded and the capsule's picture is in, when the browser has a moment.
    const soon=()=>{
      if(!core.complete||!core.naturalWidth){core.addEventListener('load',soon,{once:true});return}
      if('requestIdleCallback' in window)requestIdleCallback(start,{timeout:900});else setTimeout(start,120);
    };
    if(document.readyState==='complete')soon();else addEventListener('load',soon,{once:true});
  }
}
