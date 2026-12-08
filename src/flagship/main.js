// Start, pause, start over. The board's first markup is its home state, so Start over is exact.
const board=$('#board'),HOME=board.innerHTML;
let frozen=[],capWas='';
function showPause(on){const b=$('#pause');b.classList.toggle('on',on);b.lastChild.textContent=on?'Play':'Pause'}
function setPause(on){
  if(S.paused===on)return;
  S.paused=on;showPause(on);
  if(on){
    frozen=document.getAnimations().filter(a=>a.playState==='running');frozen.forEach(a=>a.pause());
    capWas=$('#cap').textContent;capHold=0;caption(SAY.paused);
  }else{frozen.forEach(a=>{if(a.playState==='paused')a.play()});frozen=[];capHold=0;caption(capWas)}
}
function enter(step){
  if(RM)return;
  $$('#board>.t').forEach((t,i)=>t.animate([{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}],{duration:720,delay:i*step,easing:E.expo,fill:'backwards'}));
}
function start(first){
  S.drop();S.paused=false;frozen=[];G.busy=false;quiet.disc=quiet.need=0;
  document.getAnimations().forEach(a=>{if(!(a instanceof CSSAnimation))a.cancel()});
  $('#air').textContent='';
  if(!first){const strip=$('#strip');board.innerHTML=HOME;$('#strip').replaceWith(strip)}
  W=fresh();
  showPause(false);$('#jump').hidden=true;
  W.rows.forEach(r=>$('#rows').append(r.el=rowEl(r)));fitRows();fitLog();
  addLane({name:REPORTS[0].t,kind:'fix',r:REPORTS[0],old:1},null,0,1);
  addLane({name:REPORTS[1].t,kind:'fix',r:REPORTS[1],old:1},null,500,0);
  ui.clock();ui.sub();ui.composer();postHome();
  capHold=0;$('#cap').textContent=first?SAY.start:SAY.reset;
  clockLoop();reportLoop();youLoop();
  S.wait(4400).then(()=>{W.posts.push({f:SHIPPED,v:'2.3'});pumpPosts()});
  enter(first?55:30);
}

// Your presses. Anything you press while paused plays on.
board.addEventListener('submit',e=>{e.preventDefault();hush('disc',25000);if(S.paused)setPause(false);say()});
board.addEventListener('click',e=>{
  const t=e.target.closest('button,.draft');
  if(!t||t.type==='submit')return;
  hush(tileOf(t),25000);
  if(t.id==='pause')return setPause(!S.paused);
  if(t.id==='reset')return start();
  if(t.id==='jump')return $('#need').scrollIntoView({block:'center',behavior:RM?'auto':'smooth'});
  if(S.paused)setPause(false);
  if(t.id==='swap'||t.id==='draft'){if(!W.busy){W.fi++;ui.composer()}return}
  if(t.dataset.ask){const a=W.asks.find(a=>a.id==t.dataset.ask);if(a)answer(a)}
});
board.addEventListener('change',e=>{
  const k={'g-rel':'rel','g-post':'post'}[e.target.id];
  if(!k)return;
  hush('need',25000);if(S.paused)setPause(false);
  setGate(k,e.target.checked);
});
board.addEventListener('pointermove',e=>hush(tileOf(e.target),5000),{passive:true});
board.addEventListener('focusin',e=>hush(tileOf(e.target),12000));

// The clock only runs while the board is on screen, so nothing is delivered behind your back.
let last=0,away=false,sized=0;
new IntersectionObserver(es=>{away=!es[0].isIntersecting}).observe(board);
function frame(now){
  const dt=last?now-last:16;last=now;
  if(!away)S.tick(Math.min(100,dt));
  requestAnimationFrame(frame);
}
addEventListener('resize',()=>{clearTimeout(sized);sized=setTimeout(()=>{fit();fitRows();fitLog();seat()},120)});
start(true);
requestAnimationFrame(frame);

// For checks only: hands the state and a fast-forward to whoever asks for them.
addEventListener('pill:peek',e=>Object.assign(e.detail,{S,gfx,all:[PAST,SHIPPED,...FEATURES],get:()=>W,async ff(ms){
  const ch=new MessageChannel(),tock=()=>new Promise(r=>{ch.port1.onmessage=r;ch.port2.postMessage(0)});
  for(let t=0;t<ms;t+=50){S.tick(50);await tock()}
}}));
