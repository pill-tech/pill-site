(function(){'use strict';
// top.js
// The bar stays at the top of the window (chrome.css). Once the page has moved under it, a hairline marks its edge.
// Without this script the bar still stays; it only goes without the line.
{
  const bar=document.querySelector('.top');
  if(bar){
    let on=null;
    const look=()=>{const v=scrollY>0;if(v!==on){on=v;bar.classList.toggle('stuck',v)}};
    addEventListener('scroll',look,{passive:true});
    look();
  }
}

})();
