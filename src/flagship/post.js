// Marketing. A release that shipped becomes a post: written, tightened, given a picture from the brand notes, cut to each size.
const fromChip=(v,f)=>el('span','chip dim',esc(v+' '+f.name));
const ghost=(f,w,h)=>{const g=el('div','ghost');g.style.cssText=`width:${w}px;height:${h}px`;g.append(gfx(f));return g};
const SIZES=[['#size-x i',16/9],['#size-ig i',4/5]];
// A brand note shows when it is used.
function use(sel){
  if(RM)return;
  const n=$(sel);
  if(n.classList.contains('sw'))n.animate([{width:'28px'},{width:'48px',offset:.35},{width:'28px'}],{duration:680,easing:'ease-in-out'});
  else n.animate([{transform:'none'},{transform:'scale(1.22)',offset:.35},{transform:'none'}],{duration:520,easing:'ease-in-out'});
}
// Where the example starts: the last post is out, and its picture sits in both sizes.
function postHome(){
  $('#post-txt').textContent=PAST.post[0]+PAST.post[2];
  $('#shot').replaceChildren(gfx(PAST));
  $('#from').replaceChildren(fromChip('2.2',PAST));
  SIZES.forEach(([s])=>$(s).replaceChildren(gfx(PAST,'mini')));
  $('#post-n').textContent=plural(W.posted,'post');
}
async function makePost(p){
  const f=p.f,txt=$('#post-txt'),shot=$('#shot'),st=$('#post-st'),slot=$('#from');
  caption(SAY.postStart(p.v));
  // The release it is made from comes over from What changed.
  const row=W.rows.find(r=>r.v===p.v),chip=fromChip(p.v,f);
  if(slot.firstChild)anim(slot.firstChild,[{opacity:1},{opacity:0}],{duration:180,fill:'forwards'});
  await fly(fromChip(p.v,f),box(row&&row.el||$('#chg')),box(slot),{dur:700,af:'l',at:'l'});
  slot.replaceChildren(chip);
  anim(chip,[{opacity:.4},{opacity:1}],220);
  // The last post makes room.
  st.classList.remove('hot');swapText(st,'Draft');
  const was=[txt,shot.firstChild,...SIZES.map(([s])=>$(s).firstChild)].filter(Boolean);
  was.forEach(n=>anim(n,[{opacity:1},{opacity:0}],{duration:220,easing:E.exit,fill:'forwards'}));
  await S.wait(240);
  txt.textContent='';txt.getAnimations().forEach(a=>a.cancel());
  shot.replaceChildren();SIZES.forEach(([s])=>$(s).replaceChildren());
  // Written out in full, then tightened: the clause that adds nothing is selected and cut.
  await S.wait(260);
  const [a,cut,b]=f.post;
  await type(txt,a+cut+b,{per:15});
  if(cut){
    await S.wait(380);
    txt.innerHTML=esc(a)+'<mark>'+esc(cut)+'</mark>'+esc(b);
    const m=$('mark',txt),v=$('#voice');m.offsetWidth;m.classList.add('sel');v.classList.add('sel');
    await S.wait(640);
    v.classList.remove('sel');
    anim(m,[{opacity:1},{opacity:0}],{duration:140,fill:'forwards'});
    await S.wait(150);
    txt.textContent=a+b;
  }
  // The picture, a layer at a time, in the colours and type from the brand notes.
  await S.wait(420);
  const g=gfx(f);gfxBlank(g);shot.append(g);
  gfxGround(g);use('.sw.leaf');
  await S.wait(RM?200:520);
  const t=gfxArt(g);use('.sw.song');
  await S.wait(Math.min(t,900));
  gfxHead(g);use('.sw.cpaper');use('.aa');
  await S.wait(RM?200:480);
  gfxMark(g);
  await S.wait(RM?200:640);
  // Cut to each size it goes out in.
  const r=box(shot);
  for(const [s,ar] of SIZES){
    const to=$(s);
    fly(ghost(f,r.height*ar,r.height),r,box(to),{dur:620,s1:box(to).height/r.height,o0:0}).then(()=>{
      const m=gfx(f,'mini');to.replaceChildren(m);anim(m,[{opacity:.5},{opacity:1}],200);
    });
    await S.wait(220);
  }
  await S.wait(560);
  // It goes out when you say so, or on its own if you took posts off Ask before.
  if(W.gates.post){
    const th=el('i','thumb');th.append(gfx(f,'mini'));
    st.classList.add('hot');swapText(st,'Needs you');
    ask({kind:'post',title:'Launch post',sub:'For X and Instagram',act:'Approve',post:p,thumb:th,chip:ghost(f,r.width,r.height),fly:{s1:.3,o1:.5}},shot);
    caption(SAY.postAsk,2);
    while(!p.ok)await S.wait(120);
    st.classList.remove('hot');
  }
  W.posted++;
  swapText(st,'Posted');
  swapText($('#post-n'),plural(W.posted,'post'));
  anim($('#card'),[{transform:'none'},{transform:'scale(.985)',offset:.3},{transform:'none'}],380);
  caption(SAY.posted,true);
  await S.wait(900);
}
