// "You", played by the page until you take over. It steps back the moment you come near a control,
// and stays back for a while after you press one, so a decision you leave waiting is still yours.
const G={busy:false};
const quiet={disc:0,need:0};
const hush=(k,ms)=>{if(k in quiet)quiet[k]=Math.max(quiet[k],performance.now()+ms)};
const mine=k=>performance.now()<quiet[k];
const tileOf=n=>{const t=n.closest&&n.closest('#disc,#need');return t?t.id:''};
const offscreen=n=>{const r=box(n);return r.bottom<72||r.top>innerHeight-72};
function youEl(){
  let y=$('#you');
  if(!y){y=el('div','you','<i></i><b>You</b>');y.id='you';$('#air').append(y)}
  return y;
}
async function reach(target,k,still,act){
  G.busy=true;
  const r=box(target),y=youEl();
  y.classList.toggle('l',r.left+r.width/2+64>innerWidth);
  const seen=!RM&&r.width>0&&r.top>0&&r.bottom<innerHeight&&!document.hidden;
  if(seen){
    const x1=r.left+r.width/2,y1=r.top+r.height/2,x0=Math.min(innerWidth-64,x1+96),y0=Math.min(innerHeight-40,y1+76),sx=scrollX,sy=scrollY;
    y.animate([{opacity:0,transform:`translate(${sx+x0}px,${sy+y0}px)`},{opacity:1,offset:.35},{opacity:1,transform:`translate(${sx+x1}px,${sy+y1}px)`}],{duration:760,easing:E.inout,fill:'forwards'});
    await S.wait(820);
  }
  const go=still()&&!mine(k);
  if(go){
    press(target);
    if(seen)y.firstChild.animate([{transform:'scale(1)'},{transform:'scale(.6)'},{transform:'scale(1)'}],{duration:280,easing:E.out});
    act();
    await S.wait(560);
  }
  if(seen)y.animate([{opacity:1},{opacity:0}],{duration:240,easing:'ease-out',fill:'forwards'});
  G.busy=false;
}
// One feature at a time: the next sentence comes once the last one has shipped.
const calm=()=>!W.busy&&!W.held&&!W.open&&S.t-W.lastSay>5000;
async function youLoop(){
  await S.wait(1200);
  for(;;){
    const a=W.asks[0];
    const j=$('#jump'),label=a?a.title+' needs you':'';
    j.hidden=!(a&&offscreen($('#need')));
    if(a&&j.textContent!==label)j.textContent=label;
    if(a&&a.el&&S.t-a.at>3200&&!mine('need'))await reach(a.el.querySelector('button'),'need',()=>W.asks.includes(a),()=>answer(a));
    else if(calm()&&!mine('disc'))await reach($('#send'),'disc',()=>!W.busy,say);
    await S.wait(400);
  }
}
