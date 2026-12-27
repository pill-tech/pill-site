(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// architecture.js
// The essay's contents, its drawings at full size and its copied command. Without this script the contents are plain links, the drawings
// are as they stand in the text, and the command is text to select.
{
  // The section being read is marked in the contents: the last one whose heading has passed a third of the window.
  const toc=$('.arch-toc'),links=$$('a',toc),parts=links.map(a=>document.getElementById(a.hash.slice(1)));
  // What takes the whole width passes over the contents, so they step aside while it does. On a narrow window they are not beside the text at all.
  const wide=$$('.arch-fig,.arch-end'),beside=matchMedia('(min-width: 1000px)');
  let at=null,due=0;
  const look=()=>{
    due=0;
    let now=-1;
    parts.forEach((p,i)=>{if(p.getBoundingClientRect().top<innerHeight/3)now=i});
    if(now!==at){at=now;links.forEach((a,i)=>i===now?a.setAttribute('aria-current','location'):a.removeAttribute('aria-current'))}
    const r=toc.getBoundingClientRect();
    toc.classList.toggle('under',beside.matches&&wide.some(f=>{const b=f.getBoundingClientRect();return b.top<r.bottom+16&&b.bottom>r.top-16}));
  };
  const soon=()=>{due=due||requestAnimationFrame(look)};
  addEventListener('scroll',soon,{passive:true});
  addEventListener('resize',soon,{passive:true});
  look();

  // A drawing at full size, in a <dialog>: the file alone would open without its typefaces, which the site's policy keeps to its own origin.
  const zoom=$('.arch-zoom'),room=zoom.lastElementChild,large=new Image();
  room.append(large);
  $$('.arch-fig').forEach(f=>{
    const open=()=>{
      const shown=$$('img',f).find(i=>i.offsetParent);
      if(!beside.matches||!shown)return;
      // Its own src is the wide file, and is there before the drawing has been scrolled to and fetched.
      large.src=shown.src;
      large.alt=shown.alt;
      $('p',zoom).textContent=$('figcaption span',f).textContent;
      zoom.showModal();
      room.scrollTo(0,0);
    };
    $('button',f).addEventListener('click',open);
    $$('img',f).forEach(i=>i.addEventListener('click',open));
  });
  $('button',zoom).addEventListener('click',()=>zoom.close());

  // Copy. Where the clipboard is refused, the command is selected, ready for the keyboard. analytics.js counts the press as install_sh by its data-copy.
  $$('.arch-cmd').forEach(box=>{
    const button=$('button',box),label=$('span',button),was=label.textContent,say=$('.live',box);
    let back;
    button.addEventListener('click',async()=>{
      let done=false;
      try{await navigator.clipboard.writeText(button.dataset.copy);done=true}catch{getSelection().selectAllChildren($('code',box))}
      label.textContent=done?'Copied':'Selected';
      say.textContent=done?'Install command copied':'Install command selected. Copy it with your keyboard.';
      clearTimeout(back);
      back=setTimeout(()=>{label.textContent=was;say.textContent=''},2000);
    });
  });
}

}catch(e){setTimeout(()=>{throw e})}
})();
