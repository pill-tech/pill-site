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
