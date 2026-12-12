// The example on screen is the one named in full ink beside it. Without this the list is still five working links.
// It is the last frame whose top has passed the top 28% of the screen (just below the header band, var(--top)), read from where the frames are,
// so a jump names the right one too, even when the frame jumped to is shorter than the space left below it.
{
  const links=$$('.worlds a'),frames=$$('.reel .fr');
  if(links.length&&frames.length){
    const past=new Set;
    const mark=id=>{for(const a of links){const on=a.hash==='#'+id;a.classList.toggle('on',on);on?a.setAttribute('aria-current','true'):a.removeAttribute('aria-current')}};
    const io=new IntersectionObserver(es=>{
      for(const e of es)e.isIntersecting?past.add(e.target):past.delete(e.target);
      let cur=frames[0];for(const f of frames)if(past.has(f))cur=f;
      mark(cur.id);
    },{rootMargin:'1000000px 0px -72% 0px'});
    for(const f of frames)io.observe(f);
  }
}
