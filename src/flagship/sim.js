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
