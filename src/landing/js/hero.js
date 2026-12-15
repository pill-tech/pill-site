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
// Round 7.4 is the phone's: the six projects are one row there and the chosen one is kept in sight; a finger on the threads reads their names;
// a deliverable is a sheet that can be pulled down by its head and that stands on the keyboard while a cell is typed in; and a swipe up or down
// over the picture is not a choice, so the turn-taking goes on until something is really pressed.
{
  const hive=$('.hive');
  if(hive){
    const pic=$('.hv-pic',hive),tabs=$$('.hv-tabs input',hive),minds=$$('.mind',hive);
    const lines=m=>m._l||(m._l=$$('.lines li',m)),caps=m=>m._c||(m._c=$$('.fd li',m)),box=m=>m._b||(m._b=$('.lines',m));
    const cur=()=>minds[Math.max(0,tabs.findIndex(t=>t.checked))];
    // A phone: the six capsules are one row there, scrolled sideways (.hv-row). The chosen one is kept in sight, in the middle where it can be.
    const small=matchMedia('(max-width:599px)'),row=$('.hv-row',hive);
    const show=t=>{
      if(!row||row.scrollWidth<=row.clientWidth+1)return;
      const a=row.getBoundingClientRect(),b=t.closest('label').getBoundingClientRect();
      row.scrollTo({left:row.scrollLeft+b.left-a.left-(a.width-b.width)/2,behavior:RM?'auto':'smooth'});
    };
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

    let stop=RM,hold=0,seen=true,step=0,timer=0,sw=0,swept=0;
    // (Should the names still be saying themselves, as they do once on a phone, that stops too, and the one in sight is put away.)
    const halt=()=>{stop=true;clearTimeout(timer);if(sw){clearInterval(sw);sw=0;mark(null)}hive.classList.add('hot')};
    // Only a hand fires "change": the turn-taking below sets the buttons itself. A project chosen by hand opens on its first thread again.
    // It also ends what an answer was showing: its lines are no longer read out as they change (the button chosen says its own line).
    const quiet=m=>{m._t=0;box(m).removeAttribute('aria-live')};
    hive.addEventListener('change',e=>{
      const t=e.target,hv=t.name==='hive';
      if(!hv&&(t.name||'').indexOf('th-'))return;
      halt();clearTimeout(rx);minds.forEach(quiet);
      if(hv){show(t);open(cur(),0)}else light(t.closest('.mind'));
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
    // Every way of closing a deliverable comes through here. On a phone it is a sheet, and it leaves the way it came, downwards, before it closes;
    // then() runs once it has (an answer given from inside is shown on the page only when the page is in sight again).
    const shut=(d,then)=>{
      if(!d.open||d._out)return;
      const end=()=>{d._out=0;d.classList.remove('out');d.style.transition=d.style.transform='';d.style.removeProperty('--kb');d.close();if(then)then()};
      if(RM||!small.matches)return end();
      d._out=1;d.classList.add('out');d.style.transition='transform .26s cubic-bezier(.4,0,1,1)';d.style.transform='translateY(100%)';
      setTimeout(end,270);
    };
    // A capsule becomes a button with everything it carried: its class, what it does (data-*), what describes it and the name it is counted under.
    const button=s=>{const b=document.createElement('button');b.type='button';for(const a of s.attributes)b.setAttribute(a.name,a.value);b.textContent=s.textContent;s.replaceWith(b)};
    $$('[data-act],[data-open],[data-undo],[data-close],[data-file]',hive).forEach(button);
    hive.addEventListener('click',e=>{
      const b=e.target.closest&&e.target.closest('button');if(!b)return;
      const m=b.closest('.mind'),d=b.closest('dialog'),s=b.dataset;
      halt();
      // The room the page's scrollbar takes is kept while a sheet is open (hero-open.css), so the page behind does not shift.
      if(s.open){document.documentElement.style.setProperty('--sbw',innerWidth-document.documentElement.clientWidth+'px');document.getElementById(s.open).showModal()}
      else if('close' in s)shut(d);
      else if(s.file){for(const t of $$('[data-file]',d))t.classList.toggle('on',t===b);$$('.dv-file',d).forEach((f,x)=>f.hidden=x!=s.file)}
      else if(s.act){const i=+s.act;if(d)shut(d,()=>act(m,i));else act(m,i)}
      else if(s.undo)undo(m,+s.undo);
    });
    // A press outside the sheet closes it, as Escape does: one that began outside too, so a selection dragged out of a cell does not.
    // A change in a spreadsheet is said in its foot.
    for(const d of $$('dialog.dv',hive)){
      let out=0;
      const off=e=>{const r=d.getBoundingClientRect();return e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)};
      d.addEventListener('pointerdown',e=>out=off(e));
      d.addEventListener('click',e=>{if(out&&off(e))shut(d);out=0});
      // Escape, or a phone's own way back, takes the sheet down the same way.
      d.addEventListener('cancel',e=>{if(small.matches&&!RM){e.preventDefault();shut(d)}});
      d.addEventListener('close',refit);
      d.addEventListener('sheet',()=>$('.dv-st',d).textContent='Edited by you');
      // A phone's sheet is pulled down by its head (the small bar and the row under it). It follows the finger; let go past a third of its
      // height, or with a flick, and it goes, otherwise it comes back. A pull is not a press: the capsule it began on does nothing.
      let y0=null,dy=0,t0=0;
      d.addEventListener('pointerdown',e=>{
        const t=e.clientY-d.getBoundingClientRect().top,head=e.target===d?t>=0&&t<32:!!e.target.closest('.dv-bar');
        if(head&&small.matches&&!d._out){y0=e.clientY;dy=0;t0=e.timeStamp}
      });
      d.addEventListener('pointermove',e=>{
        if(y0===null)return;
        dy=Math.max(0,e.clientY-y0);
        if(dy>6){if(!d.hasPointerCapture(e.pointerId))d.setPointerCapture(e.pointerId);d.style.transition='none';d.style.transform=`translateY(${dy}px)`}
      });
      const drop=e=>{
        if(y0===null)return;y0=null;
        if(dy<=6)return;
        if(e.type==='pointerup'&&(dy>d.offsetHeight/3||dy/Math.max(1,e.timeStamp-t0)>.6))shut(d);
        else{d.style.transition='transform .3s cubic-bezier(.22,1,.36,1)';d.style.transform=''}
      };
      d.addEventListener('pointerup',drop);d.addEventListener('pointercancel',drop);
    }
    // While a cell is typed in on a phone, the sheet stands on the keyboard: --kb is how much of the window the keyboard has taken (hero-open.css).
    const vv=window.visualViewport;
    if(vv){
      const lift=()=>{
        const d=$('dialog[open]',hive);if(!d)return;
        const a=document.activeElement,typing=small.matches&&a&&a.tagName==='INPUT'&&d.contains(a)&&Math.abs(vv.scale-1)<.02;
        const kb=typing?Math.max(0,Math.round(innerHeight-vv.height-vv.offsetTop)):0;
        if(d.style.getPropertyValue('--kb')!==kb+'px'){d.style.setProperty('--kb',kb+'px');if(kb)a.scrollIntoView({block:'nearest'})}
      };
      vv.addEventListener('resize',lift);vv.addEventListener('scroll',lift);
      hive.addEventListener('focusin',lift);hive.addEventListener('focusout',()=>setTimeout(lift,80));
    }
    // Under a finger a capsule is too small to aim at, so a touch on the threads is answered wherever it lands: the nearest thread says its name,
    // a finger drawn across reads one after another, and lifted on a thread that has a line it opens that line. A swipe up or down still moves
    // the page (touch-action, hero.css), and then nothing is shown.
    let at=null,atT=0,tUp=0;
    const mark=li=>{if(at!==li){if(at)at.classList.remove('tat');at=li;if(li)li.classList.add('tat')}};
    // The nearest: each capsule answers for itself and for half the gap on every side of it.
    const near=(f,e)=>{
      const r=f.getBoundingClientRect(),cs=getComputedStyle(f),pt=parseFloat(cs.paddingTop)||0,g=parseFloat(cs.rowGap)||0,rows=f.children.length/13;
      const x=Math.min(12,Math.max(0,Math.floor((e.clientX-r.left+g/2)/((r.width+g)/13)))),y=Math.min(rows-1,Math.max(0,Math.floor((e.clientY-r.top-pt+g/2)/((r.height-pt+g)/rows))));
      return f.children[y*13+x];
    };
    for(const f of $$('.fd',hive)){
      let on=0,x0=0,wait=0;
      f.addEventListener('pointerdown',e=>{
        if(e.pointerType==='mouse')return;
        hive.classList.add('tc');on=1;x0=e.clientX;clearTimeout(atT);clearTimeout(wait);if(sw){clearInterval(sw);sw=0}
        // Not at once: a finger only passing on its way up or down the page shows nothing.
        wait=setTimeout(()=>{if(on===1){on=2;mark(near(f,e))}},160);
      });
      f.addEventListener('pointermove',e=>{
        if(on===1&&Math.abs(e.clientX-x0)>8)on=2;
        if(on===2){clearTimeout(wait);mark(near(f,e))}
      });
      f.addEventListener('pointerup',e=>{
        if(!on)return;
        clearTimeout(wait);on=0;tUp=e.timeStamp;
        const li=near(f,e),r=$('input',li);
        mark(li);
        if(r&&!r.checked){r.checked=true;r.dispatchEvent(new Event('change',{bubbles:true}))}
        atT=setTimeout(()=>mark(null),1600);
      });
      f.addEventListener('pointercancel',()=>{clearTimeout(wait);on=0;mark(null)});
      // The press a touch ends in has been answered above, for the nearest thread: the capsule that happens to be under the finger must not answer too.
      f.addEventListener('click',e=>{if(e.timeStamp-tUp<700)e.preventDefault()},true);
    }
    // A mouse brings back the names it shows by pointing.
    hive.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&at===null)hive.classList.remove('tc')});
    // A press on the picture ends the turn-taking. A finger that only moves the page over it does not: a touch counts once it is lifted in place.
    hive.addEventListener('pointerdown',e=>{if(!stop&&e.pointerType!=='touch')halt()});
    hive.addEventListener('pointerup',e=>{if(!stop&&e.pointerType==='touch')halt()});
    hive.addEventListener('pointerenter',()=>hold|=1);hive.addEventListener('pointerleave',()=>hold&=~1);
    hive.addEventListener('focusin',()=>hold|=2);hive.addEventListener('focusout',()=>hold&=~2);
    const next=()=>{
      if(stop)return;
      if(hold||!seen||document.hidden){timer=setTimeout(next,700);return}
      const m=cur(),i=minds.indexOf(m);
      // Where nothing can be pointed at, the picture says once that a capsule has a name: before the first turn, five threads beside the open
      // one say theirs one after another, as they would under a finger, and the open one says its own last. Then the turns begin.
      if(!swept&&matchMedia('(hover:none)').matches){
        swept=1;
        const all=caps(m),k=all.indexOf($('.fd input:checked',m).closest('li')),d=k%13>=5?1:-1;let x=k-5*d;
        hive.classList.add('tc');
        sw=setInterval(()=>{if(x===k+d){clearInterval(sw);sw=0;atT=setTimeout(()=>mark(null),700)}else{mark(all[x]);x+=d}},130);
        timer=setTimeout(next,2300);return;
      }
      hive.classList.add('hot');
      if(++step<3){open(m,step);timer=setTimeout(next,3600)}
      else if(i<minds.length-1){step=0;tabs[i+1].checked=true;show(tabs[i+1]);open(minds[i+1],0);timer=setTimeout(next,4200)}
      else{stop=true;tabs[0].checked=true;show(tabs[0]);open(minds[0],0)}
    };
    if('IntersectionObserver' in window)new IntersectionObserver(es=>{seen=es[es.length-1].isIntersecting},{threshold:.15}).observe(pic);
    if(!stop)timer=setTimeout(next,5200);
  }
}
