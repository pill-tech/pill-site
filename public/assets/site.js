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

// hero.js
// The hero's picture: six projects, each its own hive mind. All of it works without this: the six tiles choose the project, and a thread's capsule
// (a radio button) chooses the line that is shown. This adds three things.
// It lights the threads the open line names, which is the picture's point: one thread knows about another.
// It keeps the picture as tall as its tallest project, and a project's lines as tall as its longest, so nothing below moves when either changes.
// And it takes turns: three threads of a project open one after another, then the next project arrives, once through the six and back to the first.
// That waits while the pointer or the focus is on the picture, while it is off screen and while the tab is hidden. A press anywhere on it, or a choice
// of your own (a project, or a thread), ends it at once, and with reduced motion it never starts. A hover opens a thread too.
{
  const hive=$('.hive');
  if(hive){
    const pic=$('.hv-pic',hive),tabs=$$('.hv-tabs input',hive),minds=$$('.mind',hive);
    const lines=m=>m._l||(m._l=$$('.lines li',m)),caps=m=>m._c||(m._c=$$('.cl li:not(.more)',m)),box=m=>m._b||(m._b=$('.lines',m));
    const cur=()=>minds[Math.max(0,tabs.findIndex(t=>t.checked))];
    const light=m=>{
      const r=$('.cl input:checked',m),names=r?$$('.ref',lines(m)[+r.value]).map(x=>x.textContent):[];
      for(const c of caps(m))c.classList.toggle('lit',names.includes(c.textContent));
    };
    const open=(m,k)=>{$(`.cl input[value="${k}"]`,m).checked=true;light(m)};
    // Every project and every line is laid out at once, out of sight, for as long as it takes to read how tall the tallest is (.hv-m, hero.css).
    // It is one task, so nothing of it is ever painted, and the project in view stays laid out throughout, so its arrival does not play again.
    const fit=()=>{
      pic.style.minHeight='';for(const m of minds)box(m).style.minHeight='';
      hive.classList.add('hv-m');
      const hs=minds.map(m=>box(m).offsetHeight);
      minds.forEach((m,i)=>box(m).style.minHeight=hs[i]+'px');
      const h=pic.offsetHeight;
      hive.classList.remove('hv-m');
      pic.style.minHeight=h+'px';
    };
    minds.forEach(light);fit();
    // Again when the picture's width changes, and once the typeface has arrived.
    let w=pic.clientWidth;
    if('ResizeObserver' in window)new ResizeObserver(()=>{const x=pic.clientWidth;if(x!==w){w=x;fit()}}).observe(pic);
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);

    let stop=RM,hold=0,seen=true,step=0,timer=0;
    const halt=()=>{stop=true;clearTimeout(timer);hive.classList.add('hot')};
    // Only a hand fires "change": the turn-taking below sets the buttons itself. A project chosen by hand opens on its first thread again.
    hive.addEventListener('change',e=>{halt();if(e.target.name==='hive')open(cur(),0);else light(e.target.closest('.mind'))});
    hive.addEventListener('pointerdown',()=>{if(!stop)halt()});
    if(matchMedia('(hover:hover) and (pointer:fine)').matches)hive.addEventListener('mouseover',e=>{
      const l=e.target.closest&&e.target.closest('.cl label');
      if(l&&!l.control.checked){halt();l.control.checked=true;light(l.closest('.mind'))}
    });
    hive.addEventListener('pointerenter',()=>hold|=1);hive.addEventListener('pointerleave',()=>hold&=~1);
    hive.addEventListener('focusin',()=>hold|=2);hive.addEventListener('focusout',()=>hold&=~2);
    const next=()=>{
      if(stop)return;
      if(hold||!seen||document.hidden){timer=setTimeout(next,700);return}
      const m=cur(),i=minds.indexOf(m);
      hive.classList.add('hot');
      if(++step<3){open(m,step);timer=setTimeout(next,2600)}
      else if(i<minds.length-1){step=0;tabs[i+1].checked=true;open(minds[i+1],0);timer=setTimeout(next,3600)}
      else{stop=true;tabs[0].checked=true;open(minds[0],0)}
    };
    if('IntersectionObserver' in window)new IntersectionObserver(es=>{seen=es[es.length-1].isIntersecting;hive.classList.toggle('off',!seen)},{threshold:.15}).observe(pic);
    if(!stop)timer=setTimeout(next,4400);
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
