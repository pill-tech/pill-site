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
