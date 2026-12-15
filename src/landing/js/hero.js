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
