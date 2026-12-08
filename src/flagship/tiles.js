// Drawing the tiles from the state. Each handoff between tiles travels, so nothing changes unseen.
const ui={};
const rect=x=>x&&x.getBoundingClientRect?box(x):x;
function swapText(n,t){if(n.textContent===t)return;n.textContent=t;anim(n,[{opacity:0,transform:'translateY(40%)'},{opacity:1,transform:'none'}],260)}
// The strip says what just happened. A line that matters holds its place for a moment and is read out
// (2 holds without reading: a decision is already read out when it lands in Needs you).
let capHold=0;
function caption(t,loud){
  if(!loud&&S.t<capHold)return;
  capHold=S.t+(loud?2600:1500);
  swapText($('#cap'),t);if(loud===true)$('#live').textContent=t;
}

// Discussion
const draftOf=()=>FEATURES[W.fi%FEATURES.length].say;
// Only whole messages show: the one that no longer fits above the rest fades out.
function fitLog(){const l=$('#log');for(const k of l.children)k.classList.toggle('cut',k.offsetTop<l.offsetTop)}
function prune(){const l=$('#log');while(l.children.length>6)l.firstChild.remove();fitLog()}
ui.sent=f=>{
  const log=$('#log'),from=box($('#draft')),li=el('li','me','<span class="vh">You: </span>'+nb(f.say));
  reflow(log,()=>{log.append(li);prune()});
  // With reduced motion nothing flies, so nothing waits out of sight for a landing.
  if(RM)anim(li,[{opacity:.4},{opacity:1}],200);else li.style.visibility='hidden';
  const to=box(li),ghost=el('ol','log',`<li class="me" style="max-width:none">${nb(f.say)}</li>`);
  ghost.style.cssText=`width:${to.width}px;display:block`;
  fly(ghost,from,to,{dur:460,af:'l',at:'l',o0:.3}).then(()=>{li.style.visibility=''});
  ui.composer(true);
};
ui.reply=text=>{
  const log=$('#log'),li=el('li','hive','<b>Hive</b>'+esc(text));
  reflow(log,()=>{log.append(li);prune()});
  anim(li,[{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],340);
  return li;
};
ui.composer=busy=>{
  busy=busy||W.busy;
  $('#composer').classList.toggle('busy',busy);
  $('#send').setAttribute('aria-disabled',busy);
  swapText($('#draft'),draftOf());
};

// In progress
const FILL=[38,58,74,100];
let laneRoom=5;
function fit(){
  const ul=$('#lanes'),kids=[...ul.children],more=$('#more'),tile=$('#work');
  const room=tile.clientHeight-parseFloat(getComputedStyle(tile).paddingBottom)-ul.offsetTop;
  let cap=laneRoom=Math.max(1,Math.floor((room+6)/40));
  const over=kids.length>cap;
  if(over)cap=Math.max(1,Math.floor((room-24+6)/40));
  kids.forEach((k,i)=>{
    const was=k.classList.contains('off'),off=i>=cap;
    k.classList.toggle('off',off);
    if(was&&!off)anim(k,[{opacity:0},{opacity:1}],320);
  });
  more.hidden=!over;
  if(over)more.textContent=`and ${kids.length-cap} more`;
  $('#work-n').textContent=kids.length||'';
}
ui.laneIn=(L,from,delay=0)=>{
  const fresh=L.kind==='fix'&&!L.old;
  const li=el('li','lane',`<i class="lane-f"></i><span class="lane-n">${esc(fresh?L.r.src:L.name)}</span><span class="lane-s">${fresh?'New':STAGES[L.stage]}</span>`);
  L.el=li;$('#lanes').append(li);fit();
  if(from&&!RM){
    li.style.visibility='hidden';
    fly(el('span','chip dim',esc(L.name)),rect(from),box(li),{dur:640,delay,af:'l',at:'l',s0:.92}).then(()=>{li.style.visibility='';anim(li,[{opacity:.5},{opacity:1}],220)});
  }else if(!L.old)anim(li,[{opacity:0,transform:'translateX(48px)'},{opacity:1,transform:'none'}],520);
  if(fresh)S.wait(1000).then(()=>swapText(li.querySelector('.lane-n'),L.name));
};
ui.laneStage=L=>{
  const li=L.el;if(!li)return;
  const f=li.querySelector('.lane-f'),done=L.stage===3;
  swapText(li.querySelector('.lane-s'),STAGES[L.stage]);
  li.classList.toggle('ready',done);
  if(!L.drawn){L.drawn=1;f.style.transition='none';f.style.transform=`translateX(${(FILL[L.stage-1]||5)-100}%)`;f.offsetWidth}
  f.style.transition=`transform ${done?360:L.pace[L.stage]}ms ${done?E.out:'linear'},background-color 240ms ease`;
  f.style.transform=`translateX(${FILL[L.stage]-100}%)`;
};
ui.laneOut=(L,to)=>{
  const li=L.el;L.el=null;
  if(!li)return S.wait(0);
  const from=box(li),seen=!li.classList.contains('off');
  reflow($('#lanes'),()=>{li.remove();fit()});
  return seen?fly(el('span','chip',esc(L.name)),from,box(to),{dur:700,af:'l',at:'l',s1:.86,o1:0}):S.wait(0);
};

// Next release
ui.clock=()=>{
  roll($('#hrs'),W.hours);
  $('#clock .unit').textContent=W.hours===1?'hour':'hours';
  $('#hrs-sr').textContent=plural(W.hours,'hour');
  $('#when').textContent=`Day ${W.day}, ${String(W.hour).padStart(2,'0')}:00`; // taste-skill-ignore: a clock's hour
};
ui.sub=bump=>{
  const n=W.ready.length,s=$('#rel-sub');
  s.textContent=`2.${W.next}, ${n?plural(n,'change')+' ready':'nothing ready yet'}`;
  if(bump)s.animate([{color:'var(--fg)'},{color:'var(--mut)'}],{duration:900,easing:'ease-out'});
};

// What changed: the newest line on top, and only whole lines.
function fitRows(){
  const ol=$('#rows'),tile=$('#chg');
  const room=tile.clientHeight-parseFloat(getComputedStyle(tile).paddingBottom)-ol.offsetTop;
  const cap=Math.max(1,Math.floor((room+2)/24));
  [...ol.children].forEach((k,i)=>k.hidden=i>=cap);
}
function rowEl(r){return el('li','',`<span class="v">${esc(r.v)}</span><span class="w">${esc(r.w)}</span>`)}
ui.changed=(row,from)=>{
  const ol=$('#rows'),li=rowEl(row);
  row.el=li;W.rows.unshift(row);W.rows.length=Math.min(W.rows.length,6);
  reflow(ol,()=>{ol.prepend(li);while(ol.children.length>6)ol.lastChild.remove();fitRows()});
  const r=rect(from);
  if(r&&r.width&&!RM){
    li.style.visibility='hidden';
    fly(el('span','chip',esc(row.v)),r,box(li),{dur:680,at:'l',s1:.8,o1:0}).then(()=>{li.style.visibility='';anim(li,[{opacity:0},{opacity:1}],240)});
  }else anim(li,[{opacity:0,transform:'translateY(-8px)'},{opacity:1,transform:'none'}],320);
};
