(function(){'use strict';
// kit.js
const RM=matchMedia('(prefers-reduced-motion:reduce)').matches;
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const el=(tag,cls,html)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(html!=null)n.innerHTML=html;return n};
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const rnd=(a,b)=>a+Math.random()*(b-a);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// The same, with any hyphenated word kept on one line.
const nb=t=>esc(t).replace(/\S*-\S*/g,'<span class="nb">$&</span>');
const E={out:'cubic-bezier(.22,1,.36,1)',expo:'cubic-bezier(.16,1,.3,1)',inout:'cubic-bezier(.76,0,.24,1)',soft:'cubic-bezier(.33,1,.68,1)',exit:'cubic-bezier(.55,.055,.675,.19)'};
const box=n=>n.getBoundingClientRect();
const nap=ms=>new Promise(r=>setTimeout(r,ms));

// One clock runs the whole example. Pause stops it; Start over drops everything that was waiting on it.
const S={t:0,paused:false,gen:0,q:[],
  wait(ms){const g=S.gen;return new Promise(r=>S.q.push({at:S.t+ms,r,g}))},
  tick(dt){
    if(S.paused)return;
    S.t+=dt;
    if(!S.q.length)return;
    const due=[],keep=[];
    for(const w of S.q)(w.at<=S.t?due:keep).push(w);
    S.q=keep;
    due.sort((a,b)=>a.at-b.at).forEach(w=>{if(w.g===S.gen)w.r()});
  },
  drop(){S.gen++;S.q=[];S.t=0}
};

// Motion goes through here, so reduced motion keeps the fades and drops the travel.
const MOVES=['transform','translate','scale','rotate','clipPath'];
function anim(node,frames,o){
  o=typeof o==='number'?{duration:o}:{...o};
  if(RM){
    frames=frames.map(f=>{const g={...f};MOVES.forEach(k=>delete g[k]);return g});
    if(!frames.some(f=>Object.keys(f).some(k=>k!=='offset'&&k!=='easing')))return null;
    o.duration=Math.min(o.duration||200,200);o.delay=0;
  }
  return node.animate(frames,{easing:E.out,...o});
}

// Carry a thing from one place to another on the layer above the board.
// It moves sideways and vertically on different curves, so the path bends like something handed over.
function fly(node,from,to,o={}){
  // The board's flights keep its clock; the tiles below it run on real time (o.real).
  const dur=o.dur||640,wait=o.real?nap:ms=>S.wait(ms);
  if(RM||document.hidden||!from.width||!to.width)return wait(RM?140:0);
  const a=el('div','fl'),b=el('div');
  b.append(node);a.append(b);$('#air').append(a);
  const w=node.offsetWidth,h=node.offsetHeight;
  // Places are measured on screen and kept on the page, so the flight scrolls with what it flies between.
  const sx=scrollX,sy=scrollY;
  const at=(r,al)=>[sx+(al==='l'?r.left:al==='r'?r.right-w:r.left+(r.width-w)/2),sy+(al==='t'?r.top:r.top+(r.height-h)/2)];
  const [x0,y0]=at(from,o.af),[x1,y1]=at(to,o.at);
  const up=y1<y0;
  const go=a.animate([{transform:`translateX(${x0}px)`},{transform:`translateX(${x1}px)`}],{duration:dur,easing:up?E.inout:E.out,fill:'both',delay:o.delay||0});
  b.animate([{transform:`translateY(${y0}px) scale(${o.s0||1})`,opacity:o.o0??1},{opacity:1,offset:.25},{opacity:1,offset:.8},{transform:`translateY(${y1}px) scale(${o.s1||1})`,opacity:o.o1??1}],
    {duration:dur,easing:up?E.out:E.inout,fill:'both',delay:o.delay||0});
  // On real time it ends when the flight itself ends, so a paused page keeps it in the air.
  return (o.real?go.finished.catch(()=>{}):wait(dur+(o.delay||0))).then(()=>a.remove());
}

// Let a list close its gaps: note where each child was, change the list, then slide each child from the old place.
function reflow(list,change,dur=340){
  const was=new Map([...list.children].map(k=>[k,box(k)]));
  change();
  if(RM)return;
  for(const k of list.children){
    const a=was.get(k);if(!a)continue;
    const b=box(k),dx=a.left-b.left,dy=a.top-b.top;
    if(Math.abs(dx)>.5||Math.abs(dy)>.5)k.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:dur,easing:E.out});
  }
}

// A figure that rolls to its new value: each digit that changed slides out as the next slides in.
// Counting down it rolls down, counting up it rolls up, and it is always one step.
function roll(node,n){
  const s=String(n),down=n<(node._n??n);node._n=n;
  if(node.firstChild&&node.firstChild.nodeType===3)node.textContent='';
  while(node.children.length<s.length)node.prepend(el('span','roll-c','<i></i>'));
  while(node.children.length>s.length)node.firstChild.remove();
  [...node.children].forEach((c,i)=>{
    const now=c.lastChild,was=now.textContent;
    if(was===s[i])return;
    now.textContent=s[i];
    if(RM||!was)return;
    const old=el('i','roll-o',was),y=down?100:-100;
    c.prepend(old);
    anim(old,[{transform:'none'},{transform:`translateY(${y}%)`}],{duration:280,easing:E.out,fill:'forwards'}).onfinish=()=>old.remove();
    anim(now,[{transform:`translateY(${-y}%)`},{transform:'none'}],{duration:280,easing:E.out});
  });
}

// Type text into a node the way a person would: a beat after punctuation, a little unevenness.
async function type(node,text,o={}){
  if(RM){node.textContent=text;o.tick&&o.tick(text.length);return}
  node.classList.add('typing');
  let due=S.t;
  for(let i=(o.from||0)+1;i<=text.length;i++){
    node.textContent=text.slice(0,i);o.tick&&o.tick(i);
    due+=(o.per||24)+(/[.,?]/.test(text[i-1])?150:0)+Math.random()*16;
    if(due>S.t)await S.wait(due-S.t);
  }
  node.classList.remove('typing');
}

// Show a press on a control, for the moments the example presses it for you.
function press(b){if(!b)return;b.classList.add('pressed');setTimeout(()=>b.classList.remove('pressed'),170)}

// Every tile takes the sentence: a tone wave out from where it was said.
function hear(from){
  if(RM)return;
  const o=box(from),cx=o.left+o.width/2,cy=o.top+o.height/2;
  $$('#board>.t').forEach(t=>{
    const r=box(t),d=Math.hypot(r.left+r.width/2-cx,r.top+r.height/2-cy);
    t.animate([{backgroundColor:'var(--tile)'},{backgroundColor:'var(--raise2)',offset:.28},{backgroundColor:'var(--tile)'}],{duration:700,delay:d*.4,easing:'ease-out'});
  });
}

// data.js
// The example: Chiffchaff, a chat app. All of it is sample content.
// A feature: what you say, its name in a release, the four tasks the hive splits it into,
// the launch post as [kept, cut while tightening, kept], and the headline on the graphic.
const F=(k,say,name,tasks,post,head)=>({k,say,name,tasks,post,head});
const FEATURES=[
  F('seal',"Let's integrate end-to-end encryption.",'End-to-end encryption',['Key exchange','Encrypt messages','Encrypt files','Security review'],
    ['Your chats are now end-to-end encrypted. Only you and the people you write to can read them. Not even us',', however nicely anyone asks','.'],'Only you two<br>can read it.'),
  F('apps','Ship mini apps.','Mini apps',['App container','Permissions','App directory','Review flow'],
    ['Mini apps are here. Split a bill, plan a trip or pick a film',' with your friends',', without leaving the chat.'],'Apps, right<br>in the chat.'),
  F('stream','Add streaming messages for AI bots.','Streaming bot replies',['Streaming API','Message updates','Bot SDK','Rate limits'],
    ['Bots can now stream their replies. You read the answer as it is written',', word by word','.'],'Read it as<br>it’s written.'),
  F('wave','Turn voice notes into text.','Voice note transcripts',['Transcription','Languages','Transcript search','Privacy review'],
    ['Can’t listen right now? Every voice note now comes with a transcript',' you can read anywhere','.'],'Read your<br>voice notes.'),
  F('clock','Let people schedule a message.','Scheduled send',['Send queue','Time picker','Time zones','Edit while queued'],
    ['Write it now, send it later. Scheduled send is here',' for every chat','.'],'Send it<br>later.'),
  F('poll','Add polls to group chats.','Polls',['Poll composer','Voting','Live results','Closing a poll'],
    ['Pizza or tacos? Settle it with a poll',' in any group chat','.'],'Ask the<br>group.'),
  F('fade','Add disappearing messages.','Disappearing messages',['Timers','Delete everywhere','Screenshot notice','Settings'],
    ['Some things shouldn’t stay. Set a timer and the message is gone',' from every device',' when you say.'],'Gone when<br>you say.'),
  F('grid','Make photos searchable.','Photo search',['On-device index','Search field','Results grid','Privacy review'],
    ['That photo from last summer? Search your chats for what is in the picture',', not just the caption','.'],'Find that<br>photo.'),
  F('call','Add group calls.','Group calls',['Call setup','Up to 12 people','Screen sharing','Network fallback'],
    ['Group calls are here. Up to 12 people, one tap',' from any group chat','.'],'Everyone,<br>on one call.'),
  F('pair','Sync chats across devices.','Multi-device sync',['Device linking','History sync','Read state','Sign out everywhere'],
    ['Start on your phone, finish on your laptop. Your chats now follow you',' to every device','.'],'Pick up where<br>you left off.')
];
// What had already shipped when the example starts.
const SHIPPED=F('thread','','Threads',[],['Replies now stay together. Start a thread on any message',' in any chat',' and keep the side conversation out of the main one.'],'Keep the<br>thread.');

// The post before that one. It is on the card when the example starts.
const PAST=F('tap','','Reactions',[],['Reactions are here. Press and hold any message to answer without typing a word.','',''],'Say it<br>with a tap.');

// A report: where it came from, the task it becomes, the line it leaves in What changed. The last flag marks a critical one.
const R=(src,t,fix,crit)=>({src,t,fix,crit:!!crit});
const REPORTS=[
  R('App Store review','Typing indicator gets stuck','Typing indicator no longer sticks'),
  R('Support email','Notifications arrive twice','Notifications arrive once'),
  R('Crash report','Crash when sending a photo','Fixed a crash when sending a photo',1),
  R('Support chat','Search misses old messages','Search finds old messages'),
  R('App Store review','Voice notes stop at 60 seconds','Voice notes can run longer'),
  R('Crash report','Crash on opening a large group','Fixed a crash in large groups',1),
  R('Support chat','Keyboard covers the last message','Keyboard no longer hides messages'),
  R('Support email','Group names are cut off','Long group names fit'),
  R('App Store review','Link previews load slowly','Faster link previews'),
  R('Support email','Contacts sync twice','Contacts sync once'),
  R('Crash report','Call drops when Wi-Fi changes','Calls survive a network change',1),
  R('App Store review','Dark mode flashes white','No white flash in dark mode'),
  R('Support chat','Read receipts out of order','Read receipts in order'),
  R('Support email','Can’t paste images on desktop','Paste images on desktop'),
  R('Support chat','Drafts are not saved','Drafts are saved'),
  R('Crash report','Crash when pasting a long message','Fixed a crash on long messages',1),
  R('App Store review','Unread count stuck at 1','Unread count clears'),
  R('Support email','Photos arrive sideways','Photos keep their rotation'),
  R('Support chat','Muted chats still buzz','Muted chats stay quiet'),
  R('App Store review','Stickers load slowly','Faster stickers')
];
const STAGES=['Building','In review','Testing','Ready'];
const REPLIES=['On it. Four tasks, in the next release.','Split into four tasks. They ship with the next release.','Started. Four tasks, out with the next release.'];
const plural=(n,w,p)=>n+' '+(n===1?w:p||w+'s');
// What the strip says, in plain words, when something happens.
const SAY={
  start:'A chat app, run by the hive. Say what you want next.',
  heard:f=>`Four tasks started for ${f.name.toLowerCase()}.`,
  report:r=>`${/^A/.test(r.src)?'An':'A'} ${r.src.toLowerCase().replace('app store','App Store')} became a task.`,
  patch:v=>`Critical fix ${v} went out right away.`,
  relAsk:v=>`Release ${v} is ready. It needs your yes.`,
  relOut:v=>`Release ${v} went out on schedule.`,
  relYes:v=>`You shipped ${v}.`,
  postStart:v=>`Writing the launch post for ${v}.`,
  postAsk:'The launch post needs your yes.',
  posted:'Posted to X and Instagram.',
  gate:(name,on)=>on?`${name} wait for your yes again.`:`${name} now go out without asking.`,
  none:'Nothing to ship this time.',paused:'Paused.',reset:'Started over.'
};

// sim.js
// The example project's state. Every tile draws from it; nothing here is scripted beyond the pools in data.js.
let W;
const pick=a=>a[Math.floor(Math.random()*a.length)];
function fresh(){
  return{live:3,next:4,patch:0,hours:48,day:61,hour:9,lanes:[],ready:[{kind:'fix',r:{fix:'Faster startup'}}],asks:[],held:null,
    gates:{rel:true,post:true},fi:0,ri:2,busy:false,open:0,posts:[],posting:false,posted:12,lastSay:-1e9,ids:0,
    rows:[{v:'2.3',w:'Threads, 4 fixes'},{v:'2.2.2',w:'Stickers send again'},{v:'2.2.1',w:'Fixed a crash on launch'}]};
}
const relLine=rel=>[...rel.feats.map(f=>f.name),rel.fixes.length?plural(rel.fixes.length,'fix','fixes'):''].filter(Boolean).join(', ');

// You say it once. The hive answers, every tile hears it, and the outcome becomes four tasks.
async function say(){
  if(W.busy)return;
  const f=FEATURES[W.fi++%FEATURES.length],run={f};
  W.busy=true;W.lastSay=S.t;W.open++;
  ui.sent(f);
  await S.wait(560);
  const from=ui.reply(pick(REPLIES));
  hear($('#disc'));
  await S.wait(420);
  f.tasks.forEach((t,i)=>addLane({name:t,kind:'task',run},from,i*110));
  caption(SAY.heard(f),true);
  await S.wait(1100);
  W.busy=false;ui.composer();
}

// A task runs through its stages on its own. Nobody hands it on.
function addLane(o,from,delay=0,stage=0){
  const L={id:++W.ids,stage,...o};
  L.pace=o.kind==='task'?[rnd(4000,6800),rnd(3000,5200),rnd(2600,4600)]:o.r.crit?[1300,1000,900]:[rnd(2300,3700),rnd(1600,2700),rnd(1500,2500)];
  W.lanes.push(L);ui.laneIn(L,from,delay);runLane(L,delay);
  return L;
}
async function runLane(L,delay){
  await S.wait(delay+(L.kind==='fix'&&!L.old?1000:0));
  for(let s=L.stage;s<3;s++){L.stage=s;ui.laneStage(L);await S.wait(L.pace[s])}
  L.stage=3;ui.laneStage(L);
  await S.wait(700);
  W.lanes.splice(W.lanes.indexOf(L),1);
  if(L.r&&L.r.crit){
    const v=`2.${W.live}.${++W.patch}`;
    caption(SAY.patch(v),true);
    await ui.laneOut(L,$('#rows'));
    ui.changed({v,w:L.r.fix});
  }else{
    await ui.laneOut(L,$('#rel-sub'));
    W.ready.push(L);ui.sub(true);
  }
}

// Bug reports and reviews from the channels become tasks on their own.
async function reportLoop(){
  await S.wait(6200);
  for(;;){
    const r=REPORTS[W.ri++%REPORTS.length];
    addLane({name:r.t,kind:'fix',r});
    caption(SAY.report(r));
    // They keep coming, and sooner when the board runs low for the room it has.
    const t=S.t,gap=rnd(4600,7600);
    while(S.t-t<(W.lanes.length<clamp(laneRoom-1,4,7)?2000:gap))await S.wait(200);
  }
}

// The release policy, said once: critical fixes right away, the rest every 48 hours. An hour passes every half second.
async function clockLoop(){
  for(;;){
    await S.wait(500);
    if(++W.hour>23){W.hour=0;W.day++}
    if(--W.hours<=0){W.hours=48;cut()}
    ui.clock();
  }
}
function cut(){
  const feats=[],fixes=[],keep=[],done=new Map();
  for(const L of W.ready)if(L.kind==='task')done.set(L.run,(done.get(L.run)||0)+1);
  for(const L of W.ready){
    if(L.kind==='fix')fixes.push(L.r);
    else if(done.get(L.run)===4){if(!feats.includes(L.run.f))feats.push(L.run.f)}
    else keep.push(L);
  }
  if(!feats.length&&!fixes.length)return caption(SAY.none);
  W.ready=keep;
  if(W.held){W.held.feats.push(...feats);W.held.fixes.push(...fixes);ui.askText(W.held.ask,relLine(W.held));ui.sub();return}
  const rel={v:`2.${W.next}`,minor:W.next++,feats,fixes};
  ui.sub();
  if(W.gates.rel){W.held=rel;rel.ask=ask({kind:'rel',title:`Release ${rel.v}`,sub:relLine(rel),act:'Ship it',rel},$('#clock'));caption(SAY.relAsk(rel.v),2)}
  else{ship(rel,$('#clock'));caption(SAY.relOut(rel.v),true)}
}
function ship(rel,from){
  W.live=rel.minor;W.patch=0;if(W.held===rel)W.held=null;
  W.open=Math.max(0,W.open-rel.feats.length);
  ui.changed({v:rel.v,w:relLine(rel)},from,rel);
  rel.feats.forEach(f=>W.posts.push({f,v:rel.v}));
  while(W.posts.length>2)W.posts.shift();
  pumpPosts();
}

// Needs you: the one place a decision waits. How much reaches it is yours to set.
function ask(a,from){a.id=++W.ids;a.at=S.t;W.asks.push(a);ui.askIn(a,from);return a}
function answer(a,auto){
  const i=W.asks.indexOf(a);if(i<0)return;
  W.asks.splice(i,1);
  const from=a.el?box(a.el):null;
  ui.askOut(a);
  if(a.kind==='rel'){ship(a.rel,from);caption(auto?SAY.relOut(a.rel.v):SAY.relYes(a.rel.v),true)}
  else a.post.ok=true;
}
function setGate(k,on){
  W.gates[k]=on;
  caption(SAY.gate(k==='rel'?'Releases':'Posts',on),true);
  if(!on)W.asks.filter(a=>a.kind===k).forEach(a=>answer(a,true));
}
async function pumpPosts(){
  if(W.posting||!W.posts.length)return;
  W.posting=true;
  await makePost(W.posts.shift());
  W.posting=false;pumpPosts();
}

// tiles.js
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

// need.js
// Needs you. The card in front is the oldest decision; the rest wait behind it.
function seat(){
  const top=W.asks[0];
  W.asks.forEach((a,i)=>{if(!a.el)return;a.el.classList.toggle('back',i>0);a.el.inert=i>0;a.el.style.zIndex=9-i});
  $('#asks').classList.toggle('has',!!top);
  $('#need-n').textContent=W.asks.length||'';
  if(top&&top.el)$('#pal').style.bottom=top.el.offsetHeight-7+'px';
}
function hop(){
  anim($('#pal'),[{transform:'translateY(0) rotate(0deg)'},{transform:'translateY(-12px) rotate(-7deg)',offset:.42},{transform:'translateY(0) rotate(0deg)'}],
    {duration:540,easing:'cubic-bezier(.34,1.56,.64,1)'});
}
ui.askIn=(a,from)=>{
  const c=el('div','ask',`<p class="ask-t">${esc(a.title)}</p><p class="ask-s">${esc(a.sub)}</p><button class="btn sm" type="button" data-ask="${a.id}">${esc(a.act)}</button>`);
  if(a.thumb){a.thumb.classList.add('ask-p');c.prepend(a.thumb)}
  a.el=c;$('#asks').append(c);seat();
  const land=()=>{
    c.style.visibility='';
    if(W.asks[0]===a){anim(c,[{opacity:0,transform:'translateY(10px) scale(.97)'},{opacity:1,transform:'none'}],{duration:420,easing:E.expo});hop()}
    else anim(c,[{opacity:0},{}],300);
  };
  const r=rect(from),to=box(c);
  if(r&&r.width&&to.width&&!RM){
    c.style.visibility='hidden';
    fly(a.chip||el('span','chip',esc(a.title)),r,to,{dur:720,o1:.3,...a.fly}).then(land);
  }else land();
  $('#live').textContent=`Needs you: ${a.title}. ${a.sub}.`;
};
ui.askOut=a=>{
  const c=a.el;a.el=null;
  if(!c)return;
  c.inert=true;
  const gone=()=>c.remove(),an=anim(c,[{opacity:1,transform:'none'},{opacity:0,transform:'scale(.94)'}],{duration:220,easing:E.exit,fill:'forwards'});
  an?an.finished.then(gone,gone):gone();
  seat();
};
ui.askText=(a,text)=>{if(!a||!a.el)return;a.sub=text;swapText(a.el.querySelector('.ask-s'),text);seat()};

// gfx.js
// The launch picture. Each feature has a small drawing made of a few plain shapes in Chiffchaff's three colours.
// A shape: kind.colour[.corner], then left, top, width, height in percent of the drawing, then how it arrives.
const ART={
  thread:'bu.p.l,0,4,78,24 ba.p,9,28,5,50,gy,.5 ba.p,9,45,13,5,gx,.5 ba.p,9,73,13,5,gx,.5 bu.s.l,24,36,76,22,sl bu.s.l,24,64,58,22,sl',
  seal:'bu.g.l,0,2,72,28 do.p,10,11,9,9 do.p,25,11,9,9 do.p,40,11,9,9 bu.g.r,28,36,72,28 do.s,40,45,9,9 do.s,55,45,9,9 do.s,70,45,9,9 ri.p,40,66,20,24,dr sq.p,33,79,34,21',
  apps:'bu.g.l,0,8,100,84 sq.p,12,20,34,27 sq.p,54,20,34,27 sq.p,12,53,34,27 sq.s,54,53,34,27',
  stream:'bu.g.l,0,12,100,76 ba.p,12,27,72,9,gx ba.p,12,45,56,9,gx ba.s,12,63,30,9,gx ba.s,46,60,5,15',
  wave:'ba.s,0,36,7,28,up ba.s,11,22,7,56,up ba.s,22,8,7,84,up ba.s,33,28,7,44,up ba.s,44,40,7,20,up ba.p,58,28,42,9,gx ba.p,58,46,42,9,gx ba.p,58,64,26,9,gx',
  clock:'ri.p,8,8,84,84 ba.p,47,22,6,31,ro ba.s,47,47,27,6,gx do.s,45,45,10,10',
  poll:'ba.g,0,10,100,20 ba.s,0,10,74,20,gx ba.g,0,40,100,20 ba.p,0,40,46,20,gx ba.g,0,70,100,20 ba.p,0,70,24,20,gx',
  fade:'bu.p.l,0,4,74,25 bu.p.l,0,37,58,25,pop,.5 bu.p.l,0,70,66,25,pop,.2 ri.s,80,5,20,20',
  grid:'sq.g,0,8,30,38 sq.g,35,8,30,38 sq.g,70,8,30,38 sq.g,0,54,30,38 sq.s,35,54,30,38 sq.g,70,54,30,38',
  call:'do.g,0,8,30,30 do.g,35,8,30,30 do.s,70,8,30,30 do.g,0,54,30,30 do.g,35,54,30,30 do.g,70,54,30,30',
  pair:'sq.p,0,14,34,72 ba.l,6,26,22,7 ba.l,6,39,14,7 sq.g,44,24,56,42 ba.p,51,34,30,7,gx ba.p,51,47,18,7,gx ba.g,39,70,66,7',
  tap:'bu.g.l,0,6,88,42 ba.p,10,19,54,8 ba.p,10,33,34,8 ba.p,6,58,26,18 ba.s,36,58,26,18 ba.g,66,58,26,18'
};
// How a shape arrives: first frame, time, curve, and where it grows from.
const ENTER={
  pop:[{opacity:0,transform:'scale(.6)'},460,E.expo],
  sl:[{opacity:0,transform:'translateX(-22%)'},520,E.expo],
  dr:[{opacity:0,transform:'translateY(-46%)'},420,E.out],
  gx:[{transform:'scaleX(0)'},640,E.inout,'0 50%'],
  gy:[{transform:'scaleY(0)'},520,E.out,'50% 0'],
  up:[{transform:'scaleY(.1)'},480,E.expo,'50% 50%'],
  ro:[{transform:'rotate(-150deg)'},900,E.inout,'50% 92%']
};
// One markup at any size: the card, the two sizes, the thumbnail on the decision.
// Small copies show the headline as bars, the way a thumbnail would.
function gfx(f,cls=''){
  const mini=/mini/.test(cls);
  const lines=f.head.split('<br>').map(t=>mini?`<span class="ln"><i style="--w:${t.length}"></i></span>`:`<span class="ln"><i>${t}</i></span>`).join('');
  const art=ART[f.k].split(' ').map(s=>{
    const [c,x,y,w,h,k,o]=s.split(',');
    return `<i class="${c.replaceAll('.',' ')}" data-k="${k||'pop'}" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%${o?`;opacity:${o}`:''}"></i>`;
  }).join('');
  const g=el('div','gfx '+cls,`<div class="g-mark"><i class="mk"></i><b>Chiffchaff</b></div><div class="g-art">${art}</div><p class="g-head">${lines}</p>`);
  g.style.setProperty('--n',Math.max(...f.head.split('<br>').map(t=>t.length)));
  if(mini)g.setAttribute('aria-hidden','true');
  else{g.setAttribute('role','img');g.setAttribute('aria-label','Picture for the post: '+f.head.replace('<br>',' '))}
  return g;
}
// The picture is made in front of you, a layer at a time. Each step returns how long it takes.
const layers=g=>['.g-mark','.g-art','.g-head'].map(s=>$(s,g));
function gfxBlank(g){g.style.visibility='hidden';layers(g).forEach(n=>n.style.visibility='hidden')}
function gfxGround(g){
  g.style.visibility='';
  if(RM)anim(g,[{opacity:0},{opacity:1}],200);
  else g.animate([{clipPath:'inset(0 0 100% 0 round 8px)'},{clipPath:'inset(0 0 0 0 round 8px)'}],{duration:1100,easing:'ease-in-out'});
  return RM?200:1100;
}
function gfxArt(g){
  const art=$('.g-art',g),kids=[...art.children];
  art.style.visibility='';
  anim(art,[{transform:'scale(1.12)'},{transform:'none'}],{duration:1500,easing:E.soft});
  kids.forEach((n,i)=>{
    const [from,duration,easing,origin]=ENTER[n.dataset.k];
    if(origin)n.style.transformOrigin=origin;
    anim(n,[from,{}],{duration,easing,delay:i*70,fill:'backwards'});
  });
  return RM?200:(kids.length-1)*70+600;
}
function gfxHead(g){
  const h=$('.g-head',g);
  h.style.visibility='';
  $$('.ln i',h).forEach((n,i)=>anim(n,[{transform:'translateY(108%)'},{transform:'none'}],{duration:640,easing:E.expo,delay:i*90,fill:'backwards'}));
  if(RM)anim(h,[{opacity:0},{opacity:1}],200);
  return RM?200:560;
}
function gfxMark(g){
  const m=$('.g-mark',g);
  m.style.visibility='';
  anim(m,[{opacity:0,transform:'translateY(-30%)'},{opacity:1,transform:'none'}],360);
  return 300;
}

// post.js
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

// you.js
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

// below.js
// The tiles under the board. Each keeps its own time, which stands still while the page is paused or the tile is off screen.
{
const tileTime=tile=>{
  let seen=false;
  new IntersectionObserver(e=>{seen=e[0].isIntersecting},{threshold:.35}).observe(tile);
  return ms=>new Promise(r=>{
    let left=ms,was=performance.now();
    const step=()=>{
      const now=performance.now(),on=seen&&!S.paused&&!document.hidden;
      if(on)left-=Math.min(120,now-was);
      was=now;
      if(left<=0)r();else if(on)requestAnimationFrame(step);else setTimeout(step,240);
    };
    step();
  });
};
const typeIn=async(node,text,w,per,fmt)=>{
  const put=t=>{if(fmt)node.innerHTML=fmt(t);else node.textContent=t};
  if(RM){put(text);return}
  node.classList.add('typing');
  for(let i=1;i<=text.length;i++){put(text.slice(0,i));await w(per+(/[.,?]/.test(text[i-1])?140:0)+Math.random()*14)}
  node.classList.remove('typing');
};
const rise=(list,n)=>{list.append(n);anim(n,[{opacity:0,transform:'translateY(12px)'},{opacity:1,transform:'none'}],{duration:400,easing:E.expo});return n};

// No managers: the sentence lands on every role in the same instant. Nobody hands it down.
const mind=async()=>{
  const tile=$('#mind');if(!tile)return;
  const w=tileTime(tile),line=$('#fan-say'),cap=line.parentNode,cells=$$('#fan li');
  let i=0;
  await w(1600);
  for(;;){
    const f=FEATURES[i=(i+1)%FEATURES.length],name=f.name.toLowerCase();
    line.textContent='';
    await typeIn(line,f.say,w,26,nb);
    await w(280);
    const from=box(cap);
    anim(cap,[{transform:'scale(1)'},{transform:'scale(.965)',offset:.35},{transform:'scale(1)'}],{duration:360});
    await Promise.all(cells.map(async c=>{
      const s=c.lastChild,r=box(s),gone=anim(s,[{opacity:1},{opacity:0}],{duration:200,fill:'forwards'});
      const chip=el('span','chip dim',esc(name));chip.style.fontSize=getComputedStyle(s).fontSize;
      await fly(chip,from,{left:r.left-14,top:r.top,width:r.width,height:r.height},{real:true,af:'r',at:'l',dur:680,s0:.92,s1:.9,o1:0});
      gone&&gone.cancel();
      s.innerHTML=nb(name);anim(s,[{opacity:0,transform:'translateY(40%)'},{opacity:1,transform:'none'}],260);
      anim(c,[{backgroundColor:'var(--raise2)'},{backgroundColor:'var(--raise)'}],{duration:620,easing:'ease-out'});
    }));
    await w(3000);
  }
};

// Outcomes: put one first and the usage follows it.
const rank=()=>{
  const oc=$('#oc');if(!oc)return;
  const w=tileTime($('#rank')),SHARE=[60,28,12];
  let mine=-1e9;
  const label=()=>[...oc.children].forEach((k,i)=>{
    const n=$('b',k).textContent;
    roll($('.oc-r',k),i+1);roll($('.oc-n',k),SHARE[i]);
    k.firstChild.setAttribute('aria-label',i?`Put ${n} first. Now number ${i+1}, with ${SHARE[i]}% of usage.`:`${n}: first, with ${SHARE[i]}% of usage.`);
  });
  const lead=k=>{
    if(k===oc.firstElementChild)return;
    const held=document.activeElement===k.firstChild;
    k.classList.add('up');setTimeout(()=>k.classList.remove('up'),660);
    reflow(oc,()=>oc.prepend(k),620);
    if(held)k.firstChild.focus({preventScroll:true});
    label();
  };
  oc.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    const k=b.parentNode,first=k===oc.firstElementChild;
    mine=performance.now();lead(k);
    $('#live-you').textContent=$('b',b).textContent+(first?' is already first.':' is now first.');
  });
  label();
  if(RM)return;
  (async()=>{for(;;){
    await w(5200);
    if(performance.now()-mine<12000)continue;
    const k=oc.lastElementChild;press(k.firstChild);await w(190);lead(k);
  }})();
};

// Recall: a few words in, the line as it was said out.
const FOUND=[
  ['why 48 hours','Critical fixes right away, the rest every <mark>48 hours</mark>.','You, Day 12'],
  ['why two dots','The mark is <mark>two dots</mark>: one calling, one answering.','You, Day 3'],
  ['who can read chats','<mark>Only the two people in a chat</mark> can read it.','You, Day 41'],
];
const recall=async()=>{
  const tile=$('#recall');if(!tile)return;
  const w=tileTime(tile),q=$('#rc-q'),hit=$('#rc-hit'),quote=$('blockquote',hit),src=$('figcaption',hit);
  let i=0;
  await w(3000);
  for(;;){
    const [ask,said,by]=FOUND[i=(i+1)%FOUND.length];
    q.textContent='';
    const dim=anim(hit,[{opacity:1},{opacity:.4}],{duration:220,fill:'forwards'});
    await typeIn(q,ask,w,62);
    await w(300);
    dim&&dim.cancel();
    quote.innerHTML=said;src.textContent=by;
    anim(quote,[{opacity:0,transform:'translateY(12px)'},{opacity:1,transform:'none'}],{duration:460,easing:E.expo});
    anim(src,[{opacity:0},{opacity:1}],{duration:320,delay:140,fill:'backwards'});
    await w(420);
    $('mark',quote).classList.add('sel');
    await w(3600);
  }
};

// Texts: anyone you add can text it, and the same mind answers. What it says about the project is read off the board at that moment.
const soon=()=>{const d=Math.floor((W.hour+W.hours)/24);return d>1?`in ${d} days`:d?'tomorrow':'today'};
const nextV=()=>W.held?W.held.v:'2.'+W.next;
const going=()=>[W.ready.length?plural(W.ready.length,'change')+' ready':'Nothing ready yet',W.lanes.length?W.lanes.length+' in progress':''].filter(Boolean).join(', ');
const needs=()=>W.asks.map(a=>a.kind==='rel'?'release '+a.rel.v:'the launch post').join(' and ');
// No line of a text ends on the first short word of a sentence, and none holds the last word alone.
const tie=t=>t.replace(/(^|[.?!:] )([^\s.?!:,]{1,4}) (?=\S)/g,'$1$2\u00a0').replace(/ (?=\S+$)/,'\u00a0');
const TEXTS=[
  ['You',()=>'Book dinner for two on Friday at 8.',()=>"Booked. Nonna's, Friday at 8."],
  ['Maya',()=>'Are we still on for Friday?',()=>"Yes. Nonna's at 8."],
  ['You',()=>`How's ${nextV()} going?`,()=>W.held?"It's ready. It's waiting for your yes.":`${going()}. It ships ${soon()}.`],
  ['Sam',()=>`Is ${nextV()} out yet?`,()=>W.held?"Not yet. It's ready to ship.":`Not yet. It ships ${soon()}.`],
  ['You',()=>'Anything need me?',()=>W.asks.length?`Yes: ${needs()}.`:'Nothing needs you.'],
];
const asst=async()=>{
  const tile=$('#asst');if(!tile)return;
  const w=tileTime(tile),log=$('#as-log');
  // Only whole messages show: one that no longer fits above the rest fades out.
  const fit=()=>{
    while(log.children.length>6)log.firstChild.remove();
    for(const k of log.children)k.classList.toggle('cut',k.offsetTop<log.offsetTop);
  };
  let i=0;
  await w(4200);
  for(;;){
    // Question and answer are read at the same instant, so they agree with each other and with the board.
    const [who,ask,answer]=TEXTS[i=(i+1)%TEXTS.length],q=ask(),a=answer();
    // A text arrives from its sender's corner.
    const li=el('li',who==='You'?'me':'them',`<b>${who}</b>${nb(tie(q))}`);
    reflow(log,()=>{log.append(li);fit()});
    anim(li,[{opacity:0,transform:'scale(.84)'},{opacity:1,transform:'none'}],{duration:380,easing:E.expo});
    await w(1100);
    // The answer opens out of a pill. The thread is measured with the pill in place, so the rest moves up in one go.
    const re=el('li','hive',`<span class="vh">Reply: </span><span class="tx">${nb(tie(a))}</span>`),tx=re.lastChild;
    reflow(log,()=>{
      log.append(re);fit();
      if(RM)return;
      const b=box(re),r=getComputedStyle(re).borderRadius,h0=Math.min(b.height,46);
      // The words keep their final measure while the bubble opens, so they never wrap again on the way.
      tx.style.width=Math.ceil(box(tx).width)+'px';
      re.animate([{width:Math.min(b.width,h0*1.4)+'px',height:h0+'px',borderRadius:h0/2+'px',opacity:0},{opacity:1,offset:.18},{width:b.width+'px',height:b.height+'px',borderRadius:r,opacity:1}],{duration:520,easing:E.expo})
        .finished.then(()=>{tx.style.width=''},()=>{});
      tx.animate([{opacity:0},{opacity:0,offset:.28},{opacity:1}],{duration:520,easing:'ease-out'});
    });
    if(RM)anim(re,[{opacity:0},{opacity:1}],200);
    await w(3600);
  }
};
// The first time a piece comes on screen, its parts arrive one after another. Nothing is hidden while it waits.
const PARTS='.fan-say,.fan-rows>li,.oc>li,.rc>*,.as-log,.facts>div,.g-acts>*,.stores>li';
if(!RM){
  const io=new IntersectionObserver(es=>es.forEach(e=>{
    if(!e.isIntersecting)return;
    io.unobserve(e.target);
    $$(PARTS,e.target).forEach((p,i)=>{
      const done=v=>{if(v.target!==p)return;p.classList.remove('arr');p.style.removeProperty('--i');p.removeEventListener('animationend',done)};
      p.addEventListener('animationend',done);
      p.style.setProperty('--i',i);p.classList.add('arr');
    });
  }),{rootMargin:'0px 0px 24px 0px'});
  $$('.low [data-ui],.facts,.g-acts,.stores').forEach(n=>io.observe(n));
}
mind();rank();recall();asst();
}

// get.js
// The way in. The download you are offered is the one for the machine you are on.
{
const ua=navigator.userAgent,pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
const phone=/iPhone|iPad|iPod|Android/i.test(ua)||(/Mac/i.test(pf)&&navigator.maxTouchPoints>1);
const os=phone?'phone':/Mac/i.test(pf)?'mac':/Linux|X11/i.test(pf)?'linux':'other';
const top=$('#dl'),a=$('#dl2'),b=$('#dl3');
if(os==='linux'&&a&&b){a.textContent='Download for Linux';b.textContent='Download for Mac'}
if(a&&(os==='mac'||os==='linux')){top.textContent=a.textContent;top.href=a.href}

// Links to a place on this page scroll there and hand it the keyboard, wherever the page is shown.
document.addEventListener('click',e=>{
  const l=e.target.closest('a[href^="#"]');if(!l)return;
  const to=$(l.getAttribute('href'));if(!to)return;
  e.preventDefault();
  to.scrollIntoView({behavior:RM?'auto':'smooth',block:'start'});
  if(to.tabIndex<0)to.focus({preventScroll:true});
});

// Pressing anything under the board plays the page on, the same as pressing something on it.
$$('.low').forEach(n=>n.addEventListener('click',e=>{if(S.paused&&e.target.closest('button'))setPause(false)}));
}

// main.js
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

})();
