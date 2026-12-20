// The film. "See it in action" is a link to the file; here it opens the film in the page instead, in a <dialog>:
// the browser keeps the focus inside it, closes it on Escape and gives the focus back to the link afterwards.
// The picture grows from the link that was pressed, plays with its sound (the press allows it) and stops loading when the room is left.
{
  const link=$('[data-film]'),room=$('#film');
  if(link&&room&&typeof room.showModal==='function'){
    const root=document.documentElement,frame=$('.film-frame',room),mould=$('template',room),press=$('.film-go',room);
    // The second the film's own Download button is drawn, and stays until the end.
    const DRAWN=66.4;
    const still=matchMedia('(prefers-reduced-motion: reduce)');
    let video=null,file='',at=0,leaving=false,go=null;
    // Built on the first opening. From then on the same player is kept, with where it was left.
    const build=()=>{
      if(video)return;
      frame.prepend(mould.content.cloneNode(true));
      video=$('video',frame);file=video.getAttribute('src');
      for(const e of ['timeupdate','seeked','ended','emptied'])video.addEventListener(e,()=>{press.hidden=!(video.currentTime>=DRAWN)});
      video.addEventListener('loadedmetadata',()=>{if(at>0&&at<video.duration-1)video.currentTime=at});
    };
    // The poster is fetched as soon as the link is pointed at, so the room opens on a picture.
    let warmed=false;
    const warm=()=>{if(warmed)return;warmed=true;const v=mould.content.querySelector('video');if(v)new Image().src=v.getAttribute('poster')};
    for(const e of ['pointerenter','focus','touchstart'])link.addEventListener(e,warm,{passive:true});

    const open=()=>{
      if(room.open)return;
      build();
      if(!video.getAttribute('src'))video.src=file;
      press.hidden=true;leaving=false;go=null;
      room.showModal();
      // The room a scrollbar took is kept while the page is held still, so the page under the film does not shift.
      const bar=innerWidth-root.clientWidth;
      root.classList.add('film-open');
      if(bar>0)document.body.style.paddingRight=bar+'px';
      // Where the picture grows from: the centre of the link, measured in the frame's own box.
      // The last opening's origin is let go first, so the shrunken frame is measured about its centre each time and the origin never drifts.
      frame.style.transformOrigin='';
      const a=link.getBoundingClientRect(),w=frame.offsetWidth,h=frame.offsetHeight,b=frame.getBoundingClientRect();
      const x=b.left+b.width/2-w/2,y=b.top+b.height/2-h/2;
      frame.style.transformOrigin=(a.left+a.width/2-x)+'px '+(a.top+a.height/2-y)+'px';
      requestAnimationFrame(()=>requestAnimationFrame(()=>room.classList.add('in')));
      // Asked for inside the press itself, so it may start with sound. If the browser still says no, the player's own button is there.
      const playing=video.play();
      if(playing)playing.catch(()=>{});
    };
    const shut=()=>{
      if(leaving||!room.open)return;
      leaving=true;
      if(video){at=video.ended?0:video.currentTime;video.pause()}
      if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
      room.classList.remove('in');
      if(still.matches)room.close();else setTimeout(()=>room.close(),250);
    };
    // However the room is left, the film stops loading, and the page takes its scroll back.
    room.addEventListener('close',()=>{
      leaving=false;root.classList.remove('film-open');document.body.style.paddingRight='';room.classList.remove('in');press.hidden=true;
      if(video){video.pause();video.removeAttribute('src');video.load()}
      // Leaving for the download: the browser has just put the focus back on the link in the hero, so the download takes it after that.
      const to=go&&document.getElementById(go);go=null;
      // The first control that is drawn takes it: the field to send the link first, where there is one, then the download for this
      // machine (the filled one, which dl.js moves to Linux there), then any link.
      if(to)requestAnimationFrame(()=>{
        const first=[...to.querySelectorAll('.ml-in'),...to.querySelectorAll('.os.dose'),...to.querySelectorAll('a,button')].find(el=>el.offsetParent!==null);
        if(first)first.focus({preventScroll:true});
      });
    });
    link.addEventListener('click',e=>{
      // A press that asks for a new tab or a download keeps the link's own meaning.
      if(e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
      e.preventDefault();open();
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
        e.preventDefault();go=next.getAttribute('href').slice(1);at=0;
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
      if(!video||e.metaKey||e.ctrlKey||e.altKey)return;
      const k=e.key.toLowerCase(),own=e.target===video,onButton=e.target.closest('a,button');
      if((k===' '||k==='enter')&&onButton)return;
      if(k==='k'||(k===' '&&!own)){e.preventDefault();if(video.paused)video.play().catch(()=>{});else video.pause()}
      else if((k==='arrowright'||k==='arrowleft')&&!own){e.preventDefault();video.currentTime=Math.max(0,Math.min(video.duration||0,video.currentTime+(k==='arrowright'?5:-5)))}
      else if(k==='m'){e.preventDefault();video.muted=!video.muted}
      else if(k==='f'&&video.requestFullscreen){e.preventDefault();if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});else video.requestFullscreen().catch(()=>{})}
    });
  }
}
