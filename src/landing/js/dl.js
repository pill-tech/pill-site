// Which download is this machine's, in the hero's row and in the download field's: a Mac's or a Linux computer's own is the filled one, however
// narrow the window. Pill runs on nothing else, so on a phone, a tablet, a Windows PC and a Chromebook neither is, nor where the device is not known.
{
  const nav=navigator,ua=nav.userAgent||'',own=nav.platform||'',pf=(nav.userAgentData&&nav.userAgentData.platform)||own,touch=nav.maxTouchPoints>1;
  const phone=/iPhone|iPod/i.test(ua)||(/Android/i.test(ua)&&/Mobile/i.test(ua));
  // An iPad says it is a Mac, and an Android tablet asking for desktop sites says it is Linux: the touch screen (and the ARM chip) give them away.
  const tablet=!phone&&(/iPad|Android/i.test(ua+pf)||(/Mac/i.test(pf)&&touch)||(/Linux (?:arm|aarch)/i.test(own)&&touch));
  const chromebook=/CrOS|Chrome ?OS/i.test(ua+pf);
  const os=phone||tablet||chromebook?'':/Mac/i.test(pf)?'mac':/Linux|X11/i.test(pf)?'linux':'';
  for(const a of $$('.os[data-os]'))a.classList.toggle('dose',a.dataset.os===os);
}
// The Linux packages (.pkg) are a <details> in both rows, so they open and download without this script. It adds two things.
// #linux-packages is the download field's: a visit that arrives there, or follows a link to it, finds the packages open. That is no press, so it is not counted.
// Opened by hand, they come into the window if they end under it, and move the page by nothing if they do not. The card opens to its height
// (site.css), so the part of it still to come is told to the window beforehand (--rest).
{
  const field=$('#linux-packages'),arrive=()=>{if(location.hash==='#linux-packages')field.open=true};
  addEventListener('hashchange',arrive);
  arrive();
  for(const p of $$('.pkg'))$('summary',p).addEventListener('click',()=>{
    if(!p.open)p.addEventListener('toggle',()=>{
      if(!p.open)return;
      p.style.setProperty('--rest',Math.max(0,$('.pkg-panel',p).getBoundingClientRect().bottom-p.getBoundingClientRect().bottom)+'px');
      p.scrollIntoView({block:'nearest'});
    },{once:true});
  });
}
