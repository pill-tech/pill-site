// The hero's picture: six projects, each its own hive mind. All of it works without this: the six capsules choose the project, a thread's capsule
// (a radio button) chooses the line that is shown, and a capsule that is pointed at shows its name. This adds three things.
// It lights the threads the open line names, which is the picture's point: one thread knows about another.
// It keeps the picture as tall as its tallest project, and a project's lines as tall as its longest, so nothing below moves when either changes.
// And it takes turns, slowly: three threads of a project open one after another, then the next project arrives, once through the six and back to the first.
// That waits while the pointer or the focus is on the picture, while it is off screen and while the tab is hidden. A press anywhere on it, or a choice
// of your own (a project, or a thread), ends it at once, and with reduced motion it never starts.
// Since Round 7.3 an ask can be answered and its deliverable opened. The two capsules on an ask are made buttons here (without script they are pictures).
// Answering one makes it a notice, takes one off the Inbox count and the red off its thread, and lets the few threads it matters to say so, one after
// another: each has a second line for it, shown in place of its first. "Undo" takes the answer back. A deliverable opens as a dialog over the page.
{
  const hive=$('.hive');
  if(hive){
    const pic=$('.hv-pic',hive),tabs=$$('.hv-tabs input',hive),minds=$$('.mind',hive);
    const lines=m=>m._l||(m._l=$$('.lines li',m)),caps=m=>m._c||(m._c=$$('.fd li',m)),box=m=>m._b||(m._b=$('.lines',m));
    const cur=()=>minds[Math.max(0,tabs.findIndex(t=>t.checked))];
    // The line in sight for a thread is its first, or its second once the ask it answers to has been answered.
    const line=(m,k)=>$(`.lines li[data-k="${k}"]:not([hidden])`,m);
    // Lit: the threads the open line names, and (m._t) the ones an answer has reached so far.
    const light=m=>{
      const r=$('.fd input:checked',m),names=(r?$$('span.ref',line(m,r.value)).map(x=>x.textContent):[]).concat(m._t||[]);
      for(const c of caps(m))c.classList.toggle('lit',names.includes(c.textContent));
    };
    const open=(m,k)=>{$(`.fd input[value="${k}"]`,m).checked=true;light(m)};
    // Every project and every line is laid out at once, out of sight, for as long as it takes to read how tall the tallest is (.hv-m, hero.css).
    // It is one task, so nothing of it is ever painted, and the project in view stays laid out throughout, so its arrival does not play again.
    // An ask is measured with its notice lying on it, and kept as tall as the taller, so answering one moves nothing either.
    const cards=$$('.ask',hive);
    const fit=()=>{
      pic.style.minHeight='';for(const n of [...minds.map(box),...cards])n.style.minHeight='';
      hive.classList.add('hv-m');
      const hs=minds.map(m=>box(m).offsetHeight),as=cards.map(a=>a.offsetHeight);
      minds.forEach((m,i)=>box(m).style.minHeight=hs[i]+'px');cards.forEach((a,i)=>a.style.minHeight=as[i]+'px');
      const h=pic.offsetHeight;
      hive.classList.remove('hv-m');
      pic.style.minHeight=h+'px';
    };
    // From here on the lighting is this script's: the mark the page came with (lit0, for the first line without script) would only go stale.
    for(const c of $$('.fd .lit0',hive))c.classList.remove('lit0');
    minds.forEach(light);fit();
    // Again when the picture's width changes, and once the typeface has arrived.
    let w=pic.clientWidth;
    // Not while a deliverable is open, though: measuring would take the focus out of the cell being typed in. Then it waits for the sheet to close.
    const refit=()=>{const x=pic.clientWidth;if(x!==w&&!$('dialog[open]',hive)){w=x;fit()}};
    if('ResizeObserver' in window)new ResizeObserver(refit).observe(pic);
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);

    let stop=RM,hold=0,seen=true,step=0,timer=0;
    const halt=()=>{stop=true;clearTimeout(timer);hive.classList.add('hot')};
    // Only a hand fires "change": the turn-taking below sets the buttons itself. A project chosen by hand opens on its first thread again.
    // It also ends what an answer was showing: its lines are no longer read out as they change (the button chosen says its own line).
    const quiet=m=>{m._t=0;box(m).removeAttribute('aria-live')};
    hive.addEventListener('change',e=>{
      const t=e.target,hv=t.name==='hive';
      if(!hv&&(t.name||'').indexOf('th-'))return;
      halt();clearTimeout(rx);minds.forEach(quiet);
      if(hv)open(cur(),0);else light(t.closest('.mind'));
    });

    // An ask, answered or taken back: the card, the count, the tone of each thread it touches, and which of a thread's two lines is in sight.
    let rx=0;
    const TONE=['ty','tw'];
    const ask=(m,i)=>$(`.ask[data-i="${i}"]`,m);
    const answer=(m,i,on)=>{
      const a=ask(m,i);
      a.classList.toggle('fin',on);$('.a0',a).hidden=on;$('.a1',a).hidden=!on;
      for(const now of $$(`.lines li[data-a="${i}"]`,m)){
        const k=now.dataset.k,was=$(`.lines li[data-k="${k}"]:not([data-a])`,m),r=$(`.fd input[value="${k}"]`,m),c=r.closest('li');
        now.hidden=!on;was.hidden=on;r.setAttribute('aria-describedby',(on?now:was).id);
        if(on)c.dataset.t=TONE.find(t=>c.classList.contains(t))||'';
        c.classList.remove(...TONE);
        const t=on?now.dataset.st&&'t'+now.dataset.st:c.dataset.t;if(t)c.classList.add(t);
      }
      // Its name is red in a sentence only while it waits for you.
      for(const r of $$('.lines span.ref',m))if(r.textContent===a.dataset.thread)r.classList.toggle('ty',!on);
      const n=$$('.ask:not(.fin)',m).length,c=$('.inb .cnt',m);
      c.textContent=n;c.hidden=!n;$('.inb .zero',m).hidden=!!n;
      $(on?'.a1 button':'.a0 button',a).focus({preventScroll:true});
    };
    // The few threads an answer matters to speak in turn, the ask's own first. Each stays lit while the next speaks, so at the end all of them are in sight.
    const act=(m,i)=>{
      clearTimeout(rx);answer(m,i,true);box(m).setAttribute('aria-live','polite');
      // On a phone the Inbox lies under Discussions: if the press was made with the sentence scrolled away, it is brought back into sight.
      $('.disc',m).scrollIntoView({block:'nearest'});
      const seq=ask(m,i).dataset.seq.split(' ');let s=0;m._t=[];
      const step=()=>{open(m,seq[s]);m._t.push($(`.fd input[value="${seq[s]}"]`,m).parentElement.textContent);if(++s<seq.length)rx=setTimeout(step,2800)};
      step();
    };
    const undo=(m,i)=>{clearTimeout(rx);quiet(m);answer(m,i,false);open(m,ask(m,i).dataset.seq.split(' ')[0])};
    // A capsule becomes a button with everything it carried: its class, what it does (data-*), what describes it and the name it is counted under.
    const button=s=>{const b=document.createElement('button');b.type='button';for(const a of s.attributes)b.setAttribute(a.name,a.value);b.textContent=s.textContent;s.replaceWith(b)};
    $$('[data-act],[data-open],[data-undo],[data-close],[data-file]',hive).forEach(button);
    hive.addEventListener('click',e=>{
      const b=e.target.closest&&e.target.closest('button');if(!b)return;
      const m=b.closest('.mind'),d=b.closest('dialog'),s=b.dataset;
      halt();
      if(s.open)document.getElementById(s.open).showModal();
      else if('close' in s)d.close();
      else if(s.file){for(const t of $$('[data-file]',d))t.classList.toggle('on',t===b);$$('.dv-file',d).forEach((f,x)=>f.hidden=x!=s.file)}
      else if(s.act){if(d)d.close();act(m,+s.act)}
      else if(s.undo)undo(m,+s.undo);
    });
    // A press outside the sheet closes it, as Escape does: one that began outside too, so a selection dragged out of a cell does not.
    // A change in a spreadsheet is said in its foot.
    for(const d of $$('dialog.dv',hive)){
      let out=0;
      const off=e=>{const r=d.getBoundingClientRect();return e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)};
      d.addEventListener('pointerdown',e=>out=off(e));
      d.addEventListener('click',e=>{if(out&&off(e))d.close();out=0});
      d.addEventListener('close',refit);
      d.addEventListener('sheet',()=>$('.dv-st',d).textContent='Edited by you');
    }
    hive.addEventListener('pointerdown',()=>{if(!stop)halt()});
    hive.addEventListener('pointerenter',()=>hold|=1);hive.addEventListener('pointerleave',()=>hold&=~1);
    hive.addEventListener('focusin',()=>hold|=2);hive.addEventListener('focusout',()=>hold&=~2);
    const next=()=>{
      if(stop)return;
      if(hold||!seen||document.hidden){timer=setTimeout(next,700);return}
      const m=cur(),i=minds.indexOf(m);
      hive.classList.add('hot');
      if(++step<3){open(m,step);timer=setTimeout(next,3600)}
      else if(i<minds.length-1){step=0;tabs[i+1].checked=true;open(minds[i+1],0);timer=setTimeout(next,4200)}
      else{stop=true;tabs[0].checked=true;open(minds[0],0)}
    };
    if('IntersectionObserver' in window)new IntersectionObserver(es=>{seen=es[es.length-1].isIntersecting},{threshold:.15}).observe(pic);
    if(!stop)timer=setTimeout(next,5200);
  }
}
