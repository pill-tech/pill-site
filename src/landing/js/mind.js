// They sort it out. The list is the jobs between the jobs, and beside it is what four threads of the project made.
// data-n on .mn-work is how many of the four jobs are done (mind.css draws each state), and the page is written with all four
// done and the ask waiting. As the section is first seen they are gone through once, each crossed out as its thread does it.
// Then one thing is left to do, and it is the one that is yours: say yes. With reduced motion nothing plays.
{
  const work=$('#mind .mn-work');
  if(work){
    const rows=$$('.mn-list li',work),jobs=rows.slice(0,-1),yours=rows[rows.length-1];
    const ask=$('#mn-ask'),yes=$('#mn-yes'),again=$('#mn-again'),live=$('#mn-live');
    const fresh=$('.mn-new',work),count=$('.mn-inbox .cnt',work);
    const ASK=ask.textContent,QUIET='Nothing needs you yet.',SAID='Set for Friday at 9:00. Nothing else needs you.';
    const ALL=jobs.length;
    let n=ALL,timer=0,wait=null;
    // The list, what was made and Inbox change together, so what is read is what is shown.
    const show=(k,said)=>{
      n=k;work.dataset.n=k;
      if(said)work.dataset.yes='';else delete work.dataset.yes;
      jobs.forEach((r,i)=>r.classList.toggle('mn-done',i<k));
      // What arrived last time goes with the state it arrived in, so a second run starts as the first did.
      if(k<2)fresh.classList.remove('mn-in');
      if(k<ALL){count.classList.remove('mn-in');yes.classList.remove('mn-in')}
      yours.classList.toggle('mn-done',!!said);
      again.hidden=!said;
      const text=said?SAID:k<ALL?QUIET:ASK;
      if(ask.textContent!==text)ask.textContent=text;
    };
    // Set without being drawn changing: for the moment it waits just out of sight.
    const quiet=k=>{work.classList.add('mn-still');show(k);void work.offsetWidth;work.classList.remove('mn-still')};
    const stop=()=>clearTimeout(timer);
    // From nothing done, one job at a time, to the ask. The whole of it is over in under five seconds: it starts on its own,
    // and nothing that does should run longer than that without a way to stop it.
    // Asked for again, the ask is said again as it returns; on the first run it is already on the page to be read.
    const play=(first,again)=>{
      stop();
      const step=()=>{
        if(n>=ALL)return;
        show(n+1);
        if(n===2)animate(fresh,'mn-in');
        if(n===ALL){animate(count,'mn-in');animate(yes,'mn-in');if(again)live.textContent=ASK}
        else timer=setTimeout(step,1150);
      };
      show(0);
      timer=setTimeout(step,first);
    };
    const wake=()=>{if(wait){wait();wait=null}};
    yes.addEventListener('click',()=>{
      wake();stop();show(ALL,true);
      live.textContent=SAID;
      // The button has gone: the one that takes its place takes the focus.
      again.focus({preventScroll:true});
    });
    again.addEventListener('click',()=>{
      live.textContent='';
      if(reduced.matches){show(ALL);yes.focus({preventScroll:true});return}
      // It hides itself, so the line it stood in keeps the focus while the jobs are gone through again.
      ask.tabIndex=-1;ask.focus({preventScroll:true});
      play(350,true);
    });
    if(!reduced.matches&&'IntersectionObserver' in window&&work.getBoundingClientRect().top>innerHeight){
      let armed=false;
      // A window that shows the whole page at once is a picture being taken of it: nothing is set back or played for that.
      const whole=()=>innerHeight>=document.documentElement.scrollHeight-4;
      // Set back to the start only while it is still wholly out of sight, so a page that is jumped to shows it as written.
      // If it leaves again without having been seen, it is put back as written.
      const near=new IntersectionObserver(([e])=>{
        if(!wait)return;
        const top=e.boundingClientRect.top;
        if(e.isIntersecting&&top>=innerHeight&&!armed&&!whole()){armed=true;quiet(0)}
        else if(armed&&(whole()||!e.isIntersecting&&top>0)){armed=false;quiet(ALL)}
      },{rootMargin:'0px 0px 70% 0px'});
      const seen=new IntersectionObserver(([e])=>{
        if(!wait||!e.isIntersecting)return;
        const was=armed&&!whole();
        // Not played: put back as written before the wait ends (wake only does that while it is still set back).
        if(!was&&armed){armed=false;quiet(ALL)}
        armed=false;wake();
        if(was)play(400);
      // Seen as soon as its first 80px are on screen, at any size: a list taller than the screen is never left waiting.
      },{rootMargin:'0px 0px -80px 0px',threshold:0});
      // A hand on it before it has played keeps what the hand asked for.
      wait=()=>{near.disconnect();seen.disconnect();if(armed){armed=false;quiet(ALL)}};
      near.observe(work);seen.observe(work);
    }
    // A page being printed shows it as written: never caught halfway through.
    addEventListener('beforeprint',()=>{wake();if(n<ALL){stop();show(ALL)}});
  }
}
// The same scene seen the other way: what the threads made, or the calls they made to do it.
{
  const ways=$$('.mn-ways button'),how=$('.mn-how'),pieces=$('.mn-pieces'),scene=$('.mn-scene');
  ways.forEach((b,i)=>b.onclick=()=>{
    // The scene keeps its height, so nothing under it moves as the two change places.
    if(!scene.style.minHeight)scene.style.minHeight=scene.offsetHeight+'px';
    ways.forEach(o=>o.setAttribute('aria-pressed',String(o===b)));
    how.hidden=!i;pieces.hidden=!!i;
  });
  addEventListener('resize',()=>{if(scene)scene.style.minHeight=''},{passive:true});
}
