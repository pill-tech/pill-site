(function(){'use strict';
// base.js
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const wait=ms=>new Promise(r=>setTimeout(r,RM?0:ms));
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const seen=(el,fn,th=.35)=>{const o=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){o.disconnect();fn()}},{threshold:th});o.observe(el)};

// motion.js
// Parts arrive once, as they are first seen. A part is only ever out of sight while it waits just below the window (.arm);
// everything further down the page stays as written. So a page that is jumped through, captured whole, printed, or whose
// observers never fire is never left with a blank stretch. Arriving (.is-in) is what plays the movement.
document.documentElement.classList.add('js');
if(!RM&&'IntersectionObserver' in window){
  const tell=(el,t)=>el.dispatchEvent(new Event(t));
  const arrive=el=>{if(el.classList.contains('is-in'))return;el.classList.add('is-in');near.unobserve(el);far.unobserve(el);inn.unobserve(el)};
  // Within one screen below the window: set back, out of sight. Already in the window when first met: simply there, so nothing blinks.
  const near=new IntersectionObserver(es=>{for(const e of es){
    const el=e.target;
    if(!e.isIntersecting||el.classList.contains('arm')||el.classList.contains('is-in'))continue;
    if(e.boundingClientRect.top<innerHeight)arrive(el);else{el.classList.add('arm');tell(el,'arm')}
  }},{rootMargin:'0px 0px 100% 0px'});
  // Further off again: put back as written. The gap between the two edges keeps a part that was set back from flickering at the first.
  const far=new IntersectionObserver(es=>{for(const e of es){
    const el=e.target;
    if(e.isIntersecting||el.classList.contains('is-in')||!el.classList.contains('arm'))continue;
    el.classList.remove('arm');tell(el,'disarm');
  }},{rootMargin:'0px 0px 150% 0px'});
  const inn=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting)arrive(e.target)},{rootMargin:'0px 0px -6% 0px'});
  for(const el of $$('.rise,.io')){near.observe(el);far.observe(el);inn.observe(el)}
  // Whatever takes the focus has arrived, wherever the browser stopped scrolling to bring it in.
  addEventListener('focusin',e=>{for(let n=e.target;n instanceof Element;n=n.parentElement)if(n.matches('.rise,.io'))arrive(n)});
}
// A picture that plays when it is chosen (aware.css) plays only while the page can be seen (.vis).
// A tab in the background starts no animation until it is next drawn, so a capture of it would show the picture before its first step.
{
  const vis=()=>document.documentElement.classList.toggle('vis',document.visibilityState==='visible');
  vis();document.addEventListener('visibilitychange',vis);
}
// The small marks that say "working" rest while they are off screen.
if(!RM&&'IntersectionObserver' in window){
  const io=new IntersectionObserver(es=>es.forEach(e=>e.target.classList.toggle('off',!e.isIntersecting)));
  $$('.busy').forEach(b=>io.observe(b));
}

// sheet.js
// A spreadsheet that works, for the two deliverables of the hero that are one (hero-open.css draws it; hero.js opens it).
// Every cell is a field. A cell that starts with = is worked out from numbers, other cells, + - * / and brackets, and from SUM, AVERAGE, MIN, MAX and ROUND
// over cells or a range (B2:B7). A cell shows its value until it takes the focus, then what it really holds, which the bar over the grid shows too and can change.
// Whatever on the page is marked data-bind="sheet!CELL" follows that cell: the figures in a letter, the amount on an ask.
// Nothing is evaluated as script: the page's policy forbids it, and so does this.
{
  const FMT={n1:v=>v.toFixed(1),n2:v=>v.toFixed(2),x2:v=>v.toFixed(2)+'×',i:v=>String(Math.round(v)),m1:v=>'$'+v.toFixed(1)+'m',d0:v=>'$'+Math.round(v).toLocaleString('en-US')};
  const fmt=(v,f)=>typeof v!=='number'?v:!isFinite(v)?'#ERR':FMT[f]?FMT[f](v):String(Math.round(v*1e6)/1e6);
  const sum=a=>a.reduce((x,y)=>x+y,0);
  const FN={SUM:sum,AVERAGE:a=>sum(a)/a.length,MIN:a=>Math.min(...a),MAX:a=>Math.max(...a),ROUND:a=>{const p=10**(a[1]||0);return Math.round(a[0]*p)/p}};
  const REF=/^[A-Z]\d\d?$/,NUM=/^[-+]?(\d+\.?\d*|\.\d+)$/;
  const work=(src,cell)=>{
    const t=src.toUpperCase().match(/\d*\.?\d+|[A-Z]+\d*|[^\sA-Z\d]/g)||[];let i=0;
    const num=v=>{if(typeof v!=='number'||isNaN(v))throw 0;return v};
    const expr=()=>{let v=term();while(t[i]==='+'||t[i]==='-')v=t[i++]==='+'?v+term():v-term();return v};
    const term=()=>{let v=fac();while(t[i]==='*'||t[i]==='/')v=t[i++]==='*'?v*fac():v/fac();return v};
    const fac=()=>{
      const k=t[i++];
      if(k==='-')return -fac();
      if(k==='+')return fac();
      if(k==='('){const v=expr();if(t[i++]!==')')throw 0;return v}
      if(/^[\d.]/.test(k||''))return +k;
      if(REF.test(k||'')){const v=cell(k);return v===''?0:num(v)}
      if(!FN[k]||t[i++]!=='(')throw 0;
      const a=[];
      while(t[i]!==')'){
        if(REF.test(t[i]||'')&&t[i+1]===':'&&REF.test(t[i+2]||'')){
          const p=t[i],q=t[i+2];i+=3;
          for(let c=p.charCodeAt(0);c<=q.charCodeAt(0);c++)for(let r=+p.slice(1);r<=+q.slice(1);r++){const v=cell(String.fromCharCode(c)+r);if(typeof v==='number')a.push(num(v))}
        }else a.push(expr());
        if(t[i]===',')i++;else if(t[i]!==')')throw 0;
      }
      i++;if(!a.length)throw 0;return FN[k](a);
    };
    const v=expr();if(i<t.length)throw 0;return v;
  };
  for(const root of $$('.sh')){
    const ins=$$('.sg input',root),raw={},by={},at=$('.fx-a',root),bar=$('.fx-in',root);let cur=ins[0],was='',memo={};
    for(const n of [...ins,bar]){n.autocomplete='off';n.spellcheck=false;n.setAttribute('autocapitalize','off')}
    for(const n of ins){raw[n.dataset.c]=n.value;by[n.dataset.c]=n}
    // What a cell is worth: a number ($1,200 is one), some words, or what its formula works out to, each worked out once a pass (memo).
    // A cell that leads back to itself is an error, not a loop: it is marked as one before it is worked out, so meeting it again on the way ends there.
    const val=c=>{
      if(c in memo)return memo[c];
      const r=(raw[c]||'').trim();
      if(r[0]!=='='){const n=r.replace(/^\$/,'').replace(/(\d),(?=\d{3}(\D|$))/g,'$1');return memo[c]=NUM.test(n)?+n:r}
      memo[c]=NaN;
      try{memo[c]=work(r.slice(1),val)}catch(e){}
      return memo[c];
    };
    const show=()=>{
      memo={};
      for(const n of ins)if(n!==document.activeElement)n.value=fmt(val(n.dataset.c),n.dataset.f);
      for(const b of $$(`[data-bind^="${root.dataset.sheet}!"]`))b.textContent=fmt(val(b.dataset.bind.split('!')[1]),b.dataset.f);
    };
    const pick=n=>{cur=n;at.textContent=n.dataset.c;if(document.activeElement!==bar)bar.value=raw[n.dataset.c]};
    // A cell shows what it really holds while it has the focus. What it held then (was) is what Escape goes back to.
    root.addEventListener('focusin',e=>{
      const n=e.target;
      if(n.dataset.c){pick(n);n.value=raw[n.dataset.c];n.select()}
      if(n.dataset.c||n===bar)was=raw[cur.dataset.c];
    });
    root.addEventListener('focusout',e=>{if(e.target.dataset.c)setTimeout(show)});
    root.addEventListener('input',e=>{
      const n=e.target;
      if(n===bar)raw[cur.dataset.c]=bar.value;else if(n.dataset.c){raw[n.dataset.c]=n.value;bar.value=n.value}else return;
      show();root.dispatchEvent(new CustomEvent('sheet',{bubbles:true}));
    });
    root.addEventListener('keydown',e=>{
      const n=e.target,c=cur.dataset.c;
      // Escape first takes back what was being typed. Only with nothing to take back does it reach the sheet this lies in, and close it.
      if(e.key==='Escape'){
        if((n===bar||n===cur)&&raw[c]!==was){e.preventDefault();raw[c]=bar.value=was;if(n===cur){n.value=was;n.select()}show()}
        return;
      }
      // Enter and the up and down arrows move along a column, as a spreadsheet's do. From the bar, Enter goes back to the cell.
      const d=e.key==='Enter'?(e.shiftKey?-1:1):e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;
      if(!d)return;
      if(n===bar){if(e.key==='Enter'){e.preventDefault();cur.focus()}return}
      if(!n.dataset.c)return;
      const to=by[c[0]+(+c.slice(1)+d)];
      if(to){e.preventDefault();to.focus()}
    });
    show();pick(cur);
  }
}

// hero.js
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

// dial.js
// The dial. The range input is the control and the pill follows it: drag the seam, or tap a kind of work to flip it.
// The pill fills with red as kinds of work are let go (--n, dial.css): empty when everything waits, full when everything runs.
{
  const dial=$('.dial'),inp=$('#dial-in'),say=$('#dial-say b');
  if(dial&&inp&&say){
    const caps=$('.caps',dial),cells=$$('.c',dial),wide=matchMedia('(min-width:1200px)');
    const SAY=['Everything waits for your yes.','Routine tasks run on their own.','Routine tasks and visuals run on their own.','Only messages and money wait for you.','Only money waits for you.','Everything runs on its own.'];
    let n=+dial.dataset.n||0,down=null,demo=null;
    // The picture and the control change together, so what is read out is always what is shown.
    // The sentence above the pill opens with "At this setting," and carries on with the same words the control reads out.
    const show=v=>{
      n=v;dial.dataset.n=v;dial.style.setProperty('--n',v);
      cells.forEach((c,i)=>c.classList.toggle('run',i<v));
      inp.value=v;inp.setAttribute('aria-valuetext',SAY[v]);
      say.textContent=SAY[v][0].toLowerCase()+SAY[v].slice(1);say.classList.remove('tick');void say.offsetWidth;say.classList.add('tick');
    };
    const set=v=>{
      v=clamp(Math.round(v),0,cells.length);
      inp.value=v;
      if(v===n)return;
      show(v);dial.classList.add('used');
    };

    // As the pill is first seen it does what the sentence above it says: it is empty at first, with everything waiting,
    // then it fills, one kind of work at a time, up to the setting the page is written with. A hand on the dial ends that at once
    // and keeps what is showing. With reduced motion, or when the page opens on the dial, it is simply at that setting.
    // It is only set back to "everything waits" while it waits just out of sight (motion.js says when), so a page
    // that is captured whole, or jumped to, shows the setting it is written with.
    const home=n;
    const stop=()=>{if(demo===null)return;clearTimeout(demo);demo=null;dial.classList.add('ready')};
    if(!RM&&home>0&&'IntersectionObserver' in window&&dial.getBoundingClientRect().top>innerHeight){
      demo=0;
      dial.addEventListener('arm',()=>{if(demo===0)show(0)});
      dial.addEventListener('disarm',()=>{if(demo===0)show(home)});
      const step=()=>{if(n<home){show(n+1);demo=setTimeout(step,600)}else stop()};
      seen(caps,()=>{if(demo!==null)demo=setTimeout(step,300)},Math.min(.6,.7*innerHeight/caps.offsetHeight));
    }else dial.classList.add('ready');

    inp.hidden=false;
    inp.addEventListener('input',()=>{stop();set(+inp.value)});
    // Reached by keyboard while it still waits out of sight, it is at the setting the page is written with, not set back.
    inp.addEventListener('focus',()=>{const held=demo===0;stop();if(held&&n!==home)show(home)});

    // Where along the pill the pointer is, 0 to 1: across it on a wide screen, down it on a narrow one.
    const along=e=>{const r=caps.getBoundingClientRect();return wide.matches?(e.clientX-r.left)/r.width:(e.clientY-r.top)/r.height};
    dial.addEventListener('pointerdown',e=>{
      if(e.button||e.target===inp)return;
      stop();
      const grip=!!e.target.closest('.grip');
      down={id:e.pointerId,x:e.clientX,y:e.clientY,drag:grip,cell:cells.indexOf(e.target.closest('.c')),from:n};
      if(grip)dial.classList.add('drag');
      try{dial.setPointerCapture(e.pointerId)}catch(_){}
    });
    dial.addEventListener('pointermove',e=>{
      if(!down||e.pointerId!==down.id)return;
      if(!down.drag){
        // On a narrow touch screen a finger moving down the pill is scrolling the page: only the handle drags there.
        if(e.pointerType==='touch'&&!wide.matches)return;
        if(Math.hypot(e.clientX-down.x,e.clientY-down.y)<8)return;
        down.drag=true;dial.classList.add('drag');
      }
      set(along(e)*cells.length);
    });
    const end=e=>{
      if(!down||e.pointerId!==down.id)return;
      // A tap flips that kind of work, and takes with it whatever the order says must follow.
      if(e.type==='pointerup'&&!down.drag&&down.cell>=0)set(down.cell<n?down.cell:down.cell+1);
      // A hand that moved the setting commits it, as a keyboard does: one change event, which is what the page's counter reads (data-demo-change).
      if(n!==down.from)inp.dispatchEvent(new Event('change',{bubbles:true}));
      // The control keeps the focus, so the arrow keys carry on from where the hand left it. No ring for a hand: that is for the keyboard.
      if(e.type==='pointerup'){dial.classList.add('ptr');inp.focus({preventScroll:true})}
      down=null;dial.classList.remove('drag');
    };
    dial.addEventListener('pointerup',end);
    dial.addEventListener('pointercancel',end);
    const keys=()=>dial.classList.remove('ptr');
    inp.addEventListener('keydown',keys);
    inp.addEventListener('blur',keys);
  }
}

// dl.js
// The download you are offered is named for the machine you are on. Anywhere else the label stays as written.
{
  const ua=navigator.userAgent,pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const phone=/iPhone|iPad|iPod|Android/i.test(ua)||(/Mac/i.test(pf)&&navigator.maxTouchPoints>1);
  const os=phone?'':/Mac/i.test(pf)?'macOS':/Linux|X11/i.test(pf)?'Linux':'';
  if(os)for(const n of $$('[data-dl]'))n.textContent='Download for '+os;
  // A phone or a tablet cannot run it, so there the first step is a link to send yourself. The page says the same by width alone, without this.
  document.documentElement.classList.add(phone?'phone':os?'desk':'other');
  // In the download sentence the red name is this machine's. It is written with macOS red, so only Linux moves it.
  if(os==='Linux')for(const a of $$('.take .os[data-os]'))a.classList.toggle('dose',a.dataset.os==='linux');
}

// send-link.js
// The phone's first step (.ml-box, in the hero and the download field): email yourself the download link, or share it, or copy it.
// The address goes once to POST /a/send-link (workers/site-analytics, src/email.ts), which sends it through Resend and keeps nothing of it.
// Where the visitor came from is read from the tab's attribution (sessionStorage pill_attr, analytics.js), as every other count is.
{
  const LINK='https://pill.dev/#download';
  const canShare=typeof navigator.share==='function',shareText=canShare?'Share link':'Copy link';
  // Set a button's words and leave its icon: the words are its <span> where it has one.
  const label=(b,t)=>{const s=b.querySelector('span');(s||b).textContent=t};
  const attr=()=>{try{const a=JSON.parse(sessionStorage.getItem('pill_attr')||'null');return a&&typeof a==='object'?a:{}}catch{return {}}};
  // The same names analytics.js sends, so the Worker counts a sent link the way it counts the rest.
  const ua=navigator.userAgent||'',pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const os=/iPhone|iPad|iPod/.test(ua)||(/Mac/.test(pf)&&navigator.maxTouchPoints>1)?'ios':/Android/.test(ua)?'android':/Win/.test(pf)?'windows':/Mac/.test(pf)?'mac':/Linux|X11|CrOS|Chrome OS/.test(pf)||/CrOS/.test(ua)?'linux':'other';
  const theme=()=>{const t=document.documentElement.getAttribute('data-theme');return t==='dark'||t==='light'?t:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'};
  const viewport=()=>{const x=innerWidth||0;return !x?'unknown':x<640?'phone':x<1024?'tablet':'desktop'};
  // A plain check before anything is sent: one @, no spaces, a dot in the domain. The Worker checks it properly.
  const valid=e=>e.length<=254&&/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(e);
  const BAD='Enter a valid email address.',FALLBACK='Could not send right now. Try Copy link instead.';

  for(const box of $$('.send-link')){
    const form=$('form[data-send-link]',box),input=$('.ml-in',box),go=$('.ml-go',box),share=$('[data-share-link]',box),msg=$('.ml-msg',box);
    if(!form||!input||!go||!msg)continue;
    const source=form.dataset.sendLink,goText=go.textContent.trim();
    // The line is always rendered, so a screen reader hears each change to it; only its words change.
    const say=(t,state)=>{msg.textContent=t||'';msg.dataset.state=state||''};
    // A bad address is marked on the field and described by the line, until the field changes or a send works.
    if(!msg.id)msg.id='ml-msg-'+source;
    const invalid=on=>{if(on){input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby',msg.id)}
      else{input.removeAttribute('aria-invalid');input.removeAttribute('aria-describedby')}};
    input.addEventListener('input',()=>invalid(false));

    // Share where the phone has a share sheet; copy where it does not, or where sharing fails for any reason but the visitor's own cancel.
    if(share){
      if(canShare){
        label(share,shareText);
        share.removeAttribute('data-track-copy');
        share.setAttribute('data-track','cta:'+share.dataset.shareLink+'-share-link');
      }
      let back=0;
      const copied=()=>{label(share,'Link copied');say('Link copied. Paste it on your computer.','ok');clearTimeout(back);
        back=setTimeout(()=>{label(share,shareText);if(msg.dataset.state==='ok'&&/^Link copied/.test(msg.textContent))say('')},2500)};
      share.addEventListener('click',async()=>{
        if(canShare){
          try{await navigator.share({title:'Pill for Mac or Linux',text:'Download Pill for Mac or Linux',url:LINK});return}
          catch(e){if(e&&e.name==='AbortError')return}
        }
        if(await copy(LINK))copied();else say('Could not copy. The link is '+LINK,'err');
      });
    }

    let busy=false;
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(busy)return;
      const email=input.value.trim();
      if(!valid(email)){say(BAD,'err');invalid(true);input.focus();return}
      busy=true;
      const a=attr();
      const body={email,source,hp:(form.elements.hp&&form.elements.hp.value)||'',path:location.pathname,
        ref:a.ref,utm_source:a.utm_source,utm_medium:a.utm_medium,utm_campaign:a.utm_campaign,os,theme:theme(),viewport:viewport()};
      form.setAttribute('aria-busy','true');input.disabled=go.disabled=true;label(go,'Sending…');say('');
      let ok=false,error='',status=0;
      try{
        const r=await fetch('/a/send-link',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
          signal:typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(15000):undefined});
        status=r.status;
        let j=null;try{j=await r.json()}catch{}
        ok=r.ok&&!!j&&j.ok===true;
        if(!ok&&j&&typeof j.error==='string')error=j.error;
      }catch{}
      busy=false;form.removeAttribute('aria-busy');input.disabled=go.disabled=false;label(go,goText);
      // After a send the focus waits on the button, not the field, so a phone does not raise its keyboard again.
      if(ok){input.value='';invalid(false);say('Sent. Check your email for the download link.','ok');go.focus();return}
      // Only words the visitor can act on are shown as the Worker wrote them: a bad address, or too many sends.
      // Anything else (403, 413, another 400, 5xx, no answer) gets the fallback, naming the button this phone shows.
      const bad=status===400&&error===BAD;
      if(bad)invalid(true);
      say((bad||(status===429&&error)?error:FALLBACK).replace('Copy link',shareText),'err');
      // Disabling the field during the send dropped the focus: it goes back to the field.
      input.focus();
    });
  }

  // The clipboard, or where it is refused, a selected field and the browser's copy. That copy is not counted again as text copied from the page.
  async function copy(t){
    try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(t);return true}}catch{}
    const ta=document.createElement('textarea');
    ta.value=t;ta.className='vh';ta.setAttribute('readonly','');ta.setAttribute('aria-hidden','true');ta.tabIndex=-1;
    ta.addEventListener('copy',e=>e.stopPropagation());
    const was=document.activeElement;
    document.body.append(ta);
    let ok=false;
    try{ta.focus({preventScroll:true});ta.select();ta.setSelectionRange(0,t.length);ok=document.execCommand('copy')}catch{}
    ta.remove();
    if(was&&was.focus)was.focus({preventScroll:true});
    return ok;
  }
}

})();
