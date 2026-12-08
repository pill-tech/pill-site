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
