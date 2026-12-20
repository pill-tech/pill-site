// Just text it: each chat ends on a reply, and with script that reply arrives as its phone comes into view, the way its app shows it.
// A reply is held back only while its phone waits just out of sight. A page read without script, captured whole, or scrolled past shows
// every message, and so does a reader who asked for reduced motion.
{
  const row=$('#assistant .tx-row'),phones=$$('#assistant .tx-ph');
  // On a narrow window the row is drawn sideways. There it takes the keyboard's focus, so the arrow keys can move it.
  if(row){
    const fit=()=>{
      if(row.scrollWidth>row.clientWidth+1){row.tabIndex=0;row.setAttribute('role','group');row.setAttribute('aria-label','Three chats. Scroll sideways for the next.')}
      else for(const a of ['tabindex','role','aria-label'])row.removeAttribute(a);
    };
    fit();
    addEventListener('resize',fit,{passive:true});
  }
  // A bubble is as wide as its longest line, as in the apps. A stylesheet leaves a bubble that wraps at its full measure,
  // so each one is measured as it is laid out and given that width, in ems, so it keeps it as the screen scales.
  // In WhatsApp and Telegram the time needs its room too: beside the last line where it fits, under it where it does not.
  // Left without a list, every bubble on the page; a reply held back is measured as it arrives, at the size the screens are then.
  const hug=(ms=$$('#assistant .tx-m'))=>{
    for(const m of ms){
      if(m.hidden||m.classList.contains('tx-pic')||m.classList.contains('tx-dots'))continue;
      m.style.width='';
      const box=$('.tx-t',m)||m,meta=$('.tx-meta',m),lines=[];
      for(const n of box.childNodes){
        if(n.nodeType===1&&n.classList.contains('vh'))continue;
        const r=document.createRange();
        r.selectNodeContents(n);
        for(const q of r.getClientRects())if(q.width>.5)lines.push(q);
      }
      if(!lines.length)continue;
      const left=Math.min(...lines.map(q=>q.left)),foot=Math.max(...lines.map(q=>q.bottom));
      let wide=Math.max(...lines.map(q=>q.right))-left;
      if(meta){
        const room=parseFloat(getComputedStyle(box,'::after').width)||0;
        const end=Math.max(...lines.filter(q=>q.bottom>foot-2).map(q=>q.right))-left;
        wide=Math.max(wide,meta.getBoundingClientRect().top>=foot-2?room:end+room);
      }
      const cs=getComputedStyle(m),need=wide+parseFloat(cs.paddingLeft)+parseFloat(cs.paddingRight);
      if(need<m.getBoundingClientRect().width-1)m.style.width=(need/parseFloat(cs.fontSize)+.04).toFixed(3)+'em';
    }
  };
  if(row){
    hug();
    // The screens scale with the window. A line can break elsewhere at another size, so the bubbles are measured again once it settles.
    let t=0;
    if('ResizeObserver' in window)new ResizeObserver(()=>{clearTimeout(t);t=setTimeout(hug,160)}).observe(row);
  }
  if(phones.length&&'IntersectionObserver' in window&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    // A phone is idle, then armed (its reply held back), then playing, then done.
    const state=new WeakMap(),runs=new WeakMap();
    const kind=ph=>['im','wa','tg'].find(k=>$('.tx-scr',ph).classList.contains('tx-'+k));
    const list=ph=>$('.tx-msgs',ph),late=ph=>$$('[data-late]',ph),last=ph=>$('[data-last]',ph);
    // The line under the name in the bar: "online" or "bot", and "typing…" while a reply is written.
    const sub=(ph,text)=>{const s=$('.tx-sub',ph);if(!s)return;if(!s.dataset.was)s.dataset.was=s.textContent;s.textContent=text||s.dataset.was;s.classList.toggle('tx-busy',!!text)};
    // A thread stands on its last message. When that changes, what was there keeps its place for a moment and then moves up.
    const grow=(ol,change)=>{
      const before=ol.offsetHeight;
      change();
      const by=ol.offsetHeight-before;
      if(!by)return;
      ol.style.transition='none';ol.style.transform='translateY('+by+'px)';
      void ol.offsetHeight;
      ol.style.transition='';ol.style.transform='';
    };
    const arrive=(ol,el)=>grow(ol,()=>{el.hidden=false;hug([el]);el.classList.add('tx-pop')});
    // What each app shows before a reply: iMessage, three dots in a bubble; WhatsApp, the ticks turn blue and the bar says typing;
    // Telegram, the second tick, typing in the bar, and then your own answer goes out with one tick and gets its second.
    const SHOW={
      async im(ph,go){
        const ol=list(ph),dots=$('.tx-dots',ol),[reply]=late(ph);
        await go(500);arrive(ol,dots);
        await go(1500);grow(ol,()=>{dots.hidden=true;reply.hidden=false;hug([reply]);reply.classList.add('tx-pop')});
      },
      async wa(ph,go){
        const ol=list(ph),[reply]=late(ph);
        await go(450);last(ph).classList.remove('tx-unread');
        await go(450);sub(ph,'typing…');
        await go(1400);arrive(ol,reply);sub(ph);
      },
      async tg(ph,go){
        const ol=list(ph),[reply,mine]=late(ph);
        await go(450);last(ph).classList.remove('tx-one');
        await go(400);sub(ph,'typing…');
        await go(1300);arrive(ol,reply);sub(ph);
        await go(1100);mine.classList.add('tx-one');arrive(ol,mine);
        await go(650);mine.classList.remove('tx-one');
      },
    };
    const arm=ph=>{
      state.set(ph,'armed');
      for(const el of late(ph))el.hidden=true;
      const mark={wa:'tx-unread',tg:'tx-one'}[kind(ph)];
      if(mark)last(ph).classList.add(mark);
    };
    // Everything as the page is written: every message there, nothing mid-way. A reply that was still arriving is let go of
    // first: while it grows into place it is drawn smaller than it is, and would be measured so.
    const settle=(ph,to)=>{
      const run=runs.get(ph);if(run)run.live=false;
      for(const el of late(ph)){el.hidden=false;el.classList.remove('tx-one','tx-pop')}
      const dots=$('.tx-dots',ph);if(dots)dots.hidden=true;
      hug(late(ph));
      const l=last(ph);if(l)l.classList.remove('tx-unread','tx-one');
      sub(ph);
      const ol=list(ph);ol.style.transition='none';ol.style.transform='';void ol.offsetHeight;ol.style.transition='';
      state.set(ph,to);
    };
    const play=async(ph,after)=>{
      const run={live:true};runs.set(ph,run);state.set(ph,'playing');
      const go=ms=>new Promise((yes,no)=>setTimeout(()=>run.live?yes():no(run),ms));
      try{await go(after);await SHOW[kind(ph)](ph,go);if(run.live)state.set(ph,'done')}
      catch(e){if(e!==run)throw e}
    };
    const unseen=r=>r.top>=innerHeight||r.bottom<=0||r.left>=innerWidth||r.right<=0;
    // Near: the row is within most of a window's height of the window. A phone out of sight then (below, above, or further along the row)
    // is armed; one already in sight is left as written. When the row is far again, whatever was not played is put back as written.
    const near=new IntersectionObserver(es=>{
      const on=es[es.length-1].isIntersecting;
      for(const ph of phones){
        const s=state.get(ph)||'idle';
        if(on){if(s==='idle'){if(unseen(ph.getBoundingClientRect()))arm(ph);else state.set(ph,'done')}}
        else if(s==='armed')settle(ph,'idle');
        else if(s==='playing')settle(ph,'done');
      }
    },{rootMargin:'75% 0px 75% 0px'});
    // In view: most of the phone is on screen. Those that start together go one after another.
    const view=new IntersectionObserver(es=>{
      let k=0;
      for(const e of es){
        const ph=e.target,s=state.get(ph);
        // On a window shorter than the phone, most of what can show counts.
        if(s==='armed'&&e.intersectionRatio>=Math.min(.6,.75*innerHeight/e.boundingClientRect.height))play(ph,k++*850);
        else if(s==='playing'&&!e.isIntersecting)settle(ph,'done');
      }
    },{threshold:[0,.15,.3,.45,.6]});
    near.observe(row);
    for(const ph of phones)view.observe(ph);
  }
}
