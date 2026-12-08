// The way in. The download you are offered is the one for the machine you are on.
{
const ua=navigator.userAgent,pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
const phone=/iPhone|iPad|iPod|Android/i.test(ua)||(/Mac/i.test(pf)&&navigator.maxTouchPoints>1);
const os=phone?'phone':/Mac/i.test(pf)?'mac':/Linux|X11/i.test(pf)?'linux':'other';
const top=$('#dl'),a=$('#dl2'),b=$('#dl3');
if(os==='linux'&&a&&b){a.textContent='Download for Linux';b.textContent='Download for Mac'}
if(a&&(os==='mac'||os==='linux')){top.textContent=a.textContent;top.href=a.href}

// Links to a place on this page scroll there and hand it the keyboard, wherever the page is shown.
document.addEventListener('click',e=>{
  const l=e.target.closest('a[href^="#"]');if(!l)return;
  const to=$(l.getAttribute('href'));if(!to)return;
  e.preventDefault();
  to.scrollIntoView({behavior:RM?'auto':'smooth',block:'start'});
  if(to.tabIndex<0)to.focus({preventScroll:true});
});

// Pressing anything under the board plays the page on, the same as pressing something on it.
$$('.low').forEach(n=>n.addEventListener('click',e=>{if(S.paused&&e.target.closest('button'))setPause(false)}));
}
