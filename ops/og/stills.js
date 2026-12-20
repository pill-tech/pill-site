// The hero's stills (stills.html). field.js is loaded after this file, as a plain script: it brings makeField, and expects
// the build's two helpers, which are given to it here.
var $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];

// Each still: its theme, the width of the whole field in pixels, the WebP quality, and what it holds.
// 'still' is every strand on the page's ground, the picture that lies behind the capsule. 'over' is only what passes in front of
// the capsule, cut to the capsule's box, on nothing. A small still is drawn as a small field is, with about half the strands.
const STILLS={
  'mind-dark.webp':['dark',1760,.7,'still',1],
  'mind-light.webp':['light',1760,.7,'still',1],
  'tiny-dark.webp':['dark',880,.74,'still',.58],
  'tiny-light.webp':['light',880,.74,'still',.58],
  'core-over-dark.webp':['dark',1760,.84,'over',1],
  'core-over-light.webp':['light',1760,.84,'over',1],
};
const GROUND={dark:'#0d0e0e',light:'#f9f8f4'};

// Draws one still and returns it as a data: URL.
async function still(name){
  const [theme,W,q,what,part]=STILLS[name],core=document.getElementById('core');
  await core.decode();
  // The capsule's box in the field: two fifths of its width, in the middle.
  const H=Math.round(W*10/11),bw=W*.4,bh=bw*404/450,bx=(W-bw)/2,by=(H-bh)/2;
  const gl=document.createElement('canvas'),F=makeField(gl,core);
  if(!F)throw new Error('This browser has no WebGL to draw with.');
  F.size(W,H,[bx,by,bw,bh]);
  F.draw({t:0,tilt:.38,yaw:0,light:theme==='light',cap:[0,0,0],part,mode:what==='over'?2:1});
  const out=document.createElement('canvas'),x=out.getContext('2d');
  if(what==='over'){
    out.width=Math.round(bw);out.height=Math.round(bh);
    x.drawImage(gl,-bx,-by);
  }else{
    out.width=W;out.height=H;
    x.fillStyle=GROUND[theme];x.fillRect(0,0,W,H);
    x.drawImage(gl,0,0);
  }
  const lose=F.gl.getExtension('WEBGL_lose_context');
  if(lose)lose.loseContext();
  return out.toDataURL('image/webp',q);
}

for(const name of Object.keys(STILLS)){
  const a=document.createElement('a');
  a.href='#';a.textContent=name;
  a.addEventListener('click',async e=>{
    e.preventDefault();
    const save=document.createElement('a');
    save.href=await still(name);save.download=name;save.click();
  });
  document.getElementById('list').append(a);
}
