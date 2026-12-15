(function(){'use strict';
// top.js
// The bar stays at the top of the window (chrome.css). Once the page has moved under it, a hairline marks its edge.
// On a phone the bar's first row scrolls away first (top:-60px), so the line waits until the page has scrolled that far.
// Without this script the bar still stays; it only goes without the line.
{
  const bar=document.querySelector('.top');
  if(bar){
    let on=null;
    const look=()=>{const v=scrollY>Math.max(0,-parseFloat(getComputedStyle(bar).top)||0);if(v!==on){on=v;bar.classList.toggle('stuck',v)}};
    addEventListener('scroll',look,{passive:true});
    look();
    // On a phone the sections are a sheet behind "Menu" (a popover, so it opens without this). A section chosen from it puts the sheet away.
    const nav=bar.querySelector('.nav[popover]');
    if(nav&&nav.hidePopover)nav.addEventListener('click',e=>{if(e.target.closest('a')&&nav.matches(':popover-open'))nav.hidePopover()});
  }
}

})();
