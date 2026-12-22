// The capsule and its label are one thing: a word pressed in the capsule opens its line on the label, and the line that is open is
// lit in the capsule. The lines open one at a time, as the page is written with one open. The capsule is shut until it is seen.
{
  const cap=$('#inside .in-cap'),lines=$$('#inside details'),words=$$('#inside .in-cap button');
  if(cap&&lines.length){
    const light=()=>{
      const on=lines.find(d=>d.open);
      for(const w of words){
        const lit=!!on&&w.dataset.in===on.dataset.in;
        w.toggleAttribute('data-lit',lit);w.setAttribute('aria-pressed',String(lit));
      }
    };
    for(const d of lines)d.addEventListener('toggle',()=>{
      if(d.open)for(const o of lines)if(o!==d)o.open=false;
      light();
    });
    for(const w of words)w.onclick=()=>{
      const line=lines.find(d=>d.dataset.in===w.dataset.in);
      line.open=true;
      // Under one another, the label is out of sight: it comes to the line that was opened.
      if(matchMedia('(max-width:999px)').matches)line.scrollIntoView({block:'center',behavior:reduced.matches?'auto':'smooth'});
    };
    light();
    if(!reduced.matches&&'IntersectionObserver' in window&&cap.getBoundingClientRect().top>innerHeight){
      const whole=()=>innerHeight>=document.documentElement.scrollHeight-4;
      const near=new IntersectionObserver(([e])=>{
        const below=e.boundingClientRect.top>0;
        if(e.isIntersecting&&below&&e.boundingClientRect.top>=innerHeight&&!whole())cap.classList.add('in-shut');
        else if(!e.isIntersecting&&below)cap.classList.remove('in-shut');
      },{rootMargin:'0px 0px 70% 0px'});
      const seen=new IntersectionObserver(([e])=>{if(e.isIntersecting){near.disconnect();seen.disconnect();cap.classList.remove('in-shut')}},{threshold:.42});
      near.observe(cap);seen.observe(cap);
      addEventListener('beforeprint',()=>cap.classList.remove('in-shut'));
    }
  }
}
