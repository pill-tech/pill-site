(function(){'use strict';
// top.js
// The bar, on every page: light or dark, the menu on a phone, and the frosted edge once the page moves under it.
// The bar stays at the top without this script (site.css .top); its theme button and menu are drawn once it has run (.ready).
{
  const root=document.documentElement,bar=document.querySelector('.top');
  root.classList.add('ready');
  if(bar){
    let on=null;
    const look=()=>{const v=scrollY>0;if(v!==on){on=v;bar.classList.toggle('stuck',v)}};
    addEventListener('scroll',look,{passive:true});
    look();

    // Light or dark for this visit only: the choice is data-theme on <html>, kept in memory. No cookie, no storage.
    const theme=bar.querySelector('#theme'),scheme=matchMedia('(prefers-color-scheme: dark)');
    const current=()=>root.dataset.theme||(scheme.matches?'dark':'light');
    const label=()=>theme.setAttribute('aria-label','Switch to '+(current()==='light'?'dark':'light')+' mode');
    if(theme){
      label();
      scheme.addEventListener('change',label);
      theme.addEventListener('click',()=>{root.dataset.theme=current()==='light'?'dark':'light';label()});
    }

    // On a phone the section links are a sheet behind #menu. It closes on a link, a click elsewhere, Escape,
    // focus leaving the bar, and a window wide enough to show the links in the bar.
    const menu=bar.querySelector('#menu'),nav=bar.querySelector('#nav');
    if(menu&&nav){
      const show=open=>{bar.classList.toggle('open',open);menu.setAttribute('aria-expanded',String(open))};
      const isOpen=()=>bar.classList.contains('open');
      menu.addEventListener('click',()=>{const open=!isOpen();show(open);if(open)nav.querySelector('a').focus()});
      document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isOpen()){show(false);menu.focus()}});
      document.addEventListener('click',e=>{if(isOpen()&&!menu.contains(e.target))show(false)});
      bar.addEventListener('focusout',e=>{if(e.relatedTarget&&!bar.contains(e.relatedTarget))show(false)});
      matchMedia('(min-width: 761px)').addEventListener('change',()=>show(false));
    }
  }
}

})();
