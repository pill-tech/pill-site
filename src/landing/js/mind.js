// One mind, many moving parts. The three threads of a scene stand side by side on one clock, and their rows are moments.
// As the section is first seen, and whenever a scene is chosen, its moments are gone through once: a row arrives in every
// thread at the same instant, with the line of that moment across all of them. Nothing is hidden for it: until it starts, and
// with reduced motion, every row is simply there.
{
  const scenes=$$('.threads > article'),tabs=$$('#mind .choices button');
  let timers=[];
  const stop=()=>{timers.forEach(clearTimeout);timers=[];for(const s of scenes){s.classList.remove('going');for(const n of $$('.on',s))n.classList.remove('on')}};
  const go=scene=>{
    stop();
    if(reduced.matches||!scene)return;
    const lanes=$$('.lane',scene),back=$('.back',scene),now=$('.now',scene);
    const rows=lanes.map(l=>$$('ol > li',l));
    const moment=k=>{
      for(const r of rows)if(r[k])r[k].classList.add('on');
      const first=rows[0]&&rows[0][k];
      if(first)now.style.transform='translateY('+first.offsetTop+'px)';
    };
    scene.classList.add('going');
    moment(0);
    timers=[
      setTimeout(()=>moment(1),1200),
      setTimeout(()=>moment(2),2700),
      setTimeout(()=>{back.classList.add('on');now.style.transform='translateY('+back.offsetTop+'px)'},4000),
      setTimeout(()=>{scene.classList.remove('going')},5600),
    ];
  };
  const shown=()=>scenes.find(s=>!s.hidden);
  // Choosing a scene shows it (site.js) and goes through it.
  tabs.forEach((t,i)=>t.addEventListener('click',()=>go(scenes[i])));
  if('IntersectionObserver' in window&&scenes.length){
    const box=$('.threads');
    const watch=new IntersectionObserver(seen=>{if(seen[0].isIntersecting){watch.disconnect();go(shown())}},{threshold:.45});
    watch.observe(box);
  }
}
