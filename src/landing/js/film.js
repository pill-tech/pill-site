// The film. "Watch the film" is a link to the file; here it opens the film in the page instead, in a <dialog>:
// the browser keeps the focus inside it, closes it on Escape and gives the focus back to the link afterwards.
// The player is one <video> that stays in the page, never rebuilt and never emptied, so a phone's WebKit keeps the same element
// and what it has already loaded. The press opens the room and asks the film to play, with its sound, in the same moment.
// If the film will not start, or is slow to, a quiet line under it says so and offers another try and the file itself.
{
  const link=$('[data-film]'),room=$('#film'),video=room&&$('#film-video',room);
  if(link&&room&&video&&typeof room.showModal==='function'){
    const root=document.documentElement,press=$('.film-go',room);
    const help=$('[data-film-fallback]',room),status=$('[data-film-status]',room),retry=$('[data-film-retry]',room),direct=$('[data-film-direct]',room);
    // The second the film's own Download button is drawn, and stays until the end.
    const DRAWN=66.4;
    // How long the film may take to start before the line under it offers the file itself. It goes on loading meanwhile.
    const SLOW=10000;
    const still=matchMedia('(prefers-reduced-motion: reduce)');
    // attempt: each opening and each retry is a new attempt; an answer from an older one (a play() that settles late) is ignored.
    let at=0,leaving=false,go=null,attempt=0,slow=0,shown='',saying=0;
    // Told to analytics.js once per opening each: that the picture really ran, and that it reached its end.
    let told={};
    const tell=what=>{if(!room.open||told[what])return;told[what]=true;document.dispatchEvent(new CustomEvent('pill:track',{detail:{event:'demo',target:'film:'+what}}))};
    video.addEventListener('playing',()=>tell('playing'));
    video.addEventListener('ended',()=>tell('ended'));
    for(const e of ['timeupdate','seeked','ended','emptied'])video.addEventListener(e,()=>{press.hidden=!(video.currentTime>=DRAWN)});
    // After a retry the film is loaded again from its start: it goes back to where it was left.
    video.addEventListener('loadedmetadata',()=>{if(at>0&&at<video.duration-1)video.currentTime=at});

    // The line under the film. 'tap': the browser wants a press on the player itself. 'slow': still loading. 'fail': it will not play.
    const say=(kind,words)=>{
      shown=kind;
      retry.hidden=kind!=='fail';direct.hidden=kind==='tap';help.hidden=false;
      // The words go in a moment after the line is shown (VoiceOver misses a live region that fills as it appears),
      // so a screen reader hears them as news.
      clearTimeout(saying);status.textContent='';
      saying=setTimeout(()=>{if(shown===kind)status.textContent=words},150);
    };
    // Takes the line away, or only when it says one of `kinds`.
    const quiet=(...kinds)=>{
      if(kinds.length&&!kinds.includes(shown))return;
      clearTimeout(saying);shown='';help.hidden=true;retry.hidden=true;status.textContent='';
    };
    const fail=()=>{clearTimeout(slow);say('fail','Could not play the film. Try again or open it directly.')};
    const watch=id=>{
      clearTimeout(slow);
      slow=setTimeout(()=>{if(id===attempt&&room.open&&!video.error&&video.readyState<3&&!shown)say('slow','Still loading.')},SLOW);
    };
    // Asked for inside the press itself (no frame or timer before it), so it may start with sound.
    const start=()=>{
      const id=attempt;
      let playing;
      try{playing=video.play()}catch(err){fail();return}
      watch(id);
      if(playing)playing.catch(err=>{
        if(id!==attempt||!room.open)return;
        const name=err&&err.name;
        // The browser still says no to sound: the player's own Play button is there, and the press on it is allowed.
        if(name==='NotAllowedError'){if(video.paused){clearTimeout(slow);say('tap','Tap Play on the video to start.')}}
        // Cut short by a pause or a new load: what comes next answers for itself.
        else if(name!=='AbortError')fail();
      });
    };
    video.addEventListener('playing',()=>{clearTimeout(slow);quiet()});
    video.addEventListener('canplay',()=>{clearTimeout(slow);quiet('slow')});
    video.addEventListener('play',()=>{if(!room.open)return;quiet('tap');if(video.readyState<3)watch(attempt)});
    video.addEventListener('error',()=>{if(room.open&&video.error)fail()});
    // Try again: from where the film stopped, with the focus on the player (the button hides itself, and the room's keys stay live).
    retry.addEventListener('click',()=>{if(video.currentTime>0)at=video.currentTime;attempt++;video.focus({preventScroll:true});quiet();video.load();start()});

    // The poster is fetched as soon as the link is pointed at (or, at the latest, as it is pressed), so the room opens on a picture.
    let warmed=false;
    const warm=()=>{if(warmed)return;warmed=true;const p=video.dataset.poster;if(p)video.poster=p};
    for(const e of ['pointerenter','focus','touchstart'])link.addEventListener(e,warm,{passive:true});

    // True when the room is open. False when the browser would not open it: the link then keeps its own meaning, the file itself.
    const open=()=>{
      if(room.open)return true;
      warm();
      try{room.showModal()}catch(err){return false}
      attempt++;press.hidden=!(video.currentTime>=DRAWN);leaving=false;go=null;told={};quiet();
      // The room a scrollbar took is kept while the page is held still, so the page under the film does not shift.
      const bar=innerWidth-root.clientWidth;
      root.classList.add('film-open');
      if(bar>0)document.body.style.paddingRight=bar+'px';
      requestAnimationFrame(()=>requestAnimationFrame(()=>room.classList.add('in')));
      // Only a player that has failed is loaded again; one that was left part way plays on from there.
      if(video.error)video.load();
      start();
      return true;
    };
    const shut=()=>{
      if(leaving||!room.open)return;
      leaving=true;clearTimeout(slow);
      video.pause();
      if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
      room.classList.remove('in');
      if(still.matches)room.close();else setTimeout(()=>{if(leaving)room.close()},250);
    };
    // However the room is left, the film stops and the page takes its scroll back. The player keeps its film and its place,
    // except after the end or on the way to the download, when the next opening starts from the beginning.
    room.addEventListener('close',()=>{
      attempt++;clearTimeout(slow);clearTimeout(saying);quiet();
      leaving=false;root.classList.remove('film-open');document.body.style.paddingRight='';room.classList.remove('in');press.hidden=true;
      video.pause();
      at=video.ended||go?0:video.currentTime;
      if(!at&&video.currentTime)video.currentTime=0;
      // Leaving for the download: the browser has just put the focus back on the link in the hero, so the download takes it after that.
      const to=go&&document.getElementById(go);go=null;
      // The download for this machine takes it, the filled one (dl.js). Where Pill does not run none is filled, and the heading takes it:
      // the box under it comes next, and no field has the focus, so no keyboard comes up.
      if(to)requestAnimationFrame(()=>{
        const mine=$('.os.dose',to),next=mine&&mine.offsetParent!==null?mine:$('h2',to);
        if(next)next.focus({preventScroll:true});
      });
    });
    link.addEventListener('click',e=>{
      // A press that asks for a new tab or a download keeps the link's own meaning.
      if(e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
      if(open())e.preventDefault();
    });
    room.addEventListener('cancel',e=>{e.preventDefault();shut()});
    // Only a press that starts on the room around the picture leaves it: one that starts on the picture and is let go outside it does not.
    let downOnBackdrop=false;
    room.addEventListener('pointerdown',e=>{downOnBackdrop=e.target===room});
    room.addEventListener('click',e=>{
      const t=e.target;
      if((t===room&&downOnBackdrop)||t.closest('[data-film-x]')){shut();return}
      const next=t.closest('[data-film-go]');
      if(next){
        e.preventDefault();go=next.getAttribute('href').slice(1);
        // The page is taken to the download while the room still hides it, so the room opens onto it: a cut, not a journey down the page.
        const to=document.getElementById(go);
        if(to)to.scrollIntoView({behavior:'instant'});
        shut();
      }
    });
    // A player's usual keys, wherever the focus is in the room: K or Space to play and pause, the arrows to move five seconds, M for the sound, F for the whole screen.
    // The player keeps the keys it answers itself (Space and the arrows, when the focus is on it), and a button keeps Space and Enter.
    // It has no key of its own for the sound or the whole screen, so M and F are answered here even while the focus is on it.
    room.addEventListener('keydown',e=>{
      if(e.metaKey||e.ctrlKey||e.altKey)return;
      const k=e.key.toLowerCase(),own=e.target===video,onButton=e.target.closest('a,button');
      if((k===' '||k==='enter')&&onButton)return;
      if(k==='k'||(k===' '&&!own)){e.preventDefault();if(video.paused)video.play().catch(()=>{});else video.pause()}
      else if((k==='arrowright'||k==='arrowleft')&&!own){e.preventDefault();video.currentTime=Math.max(0,Math.min(video.duration||0,video.currentTime+(k==='arrowright'?5:-5)))}
      else if(k==='m'){e.preventDefault();video.muted=!video.muted}
      else if(k==='f'&&video.requestFullscreen){e.preventDefault();if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});else video.requestFullscreen().catch(()=>{})}
    });
  }
}
