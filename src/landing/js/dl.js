// What this device is, for the download: the hero's row, the download field's, and the box that sends the link to a computer (.ml-box, send-link.js).
//   A Mac or a Linux computer: its own download is the filled one, however narrow the window. It never sees the box.
//   A phone (.is-phone) cannot run Pill: the box comes first, and the files stand under "Desktop downloads".
//   A tablet, a Windows PC and a Chromebook (.is-away) cannot run it either, but have room for the row: they keep it, with no
//   download filled (nothing here is for this machine), and the box waits behind "Send to my computer".
//   Anything else (.is-other) keeps the row with none filled, or gets the box by width alone under 600px (site.css), as when this script fails.
{
  const nav=navigator,ua=nav.userAgent||'',own=nav.platform||'',pf=(nav.userAgentData&&nav.userAgentData.platform)||own,touch=nav.maxTouchPoints>1;
  const phone=/iPhone|iPod/i.test(ua)||(/Android/i.test(ua)&&/Mobile/i.test(ua));
  // An iPad says it is a Mac, and an Android tablet asking for desktop sites says it is Linux: the touch screen (and the ARM chip) give them away.
  const tablet=!phone&&(/iPad|Android/i.test(ua+pf)||(/Mac/i.test(pf)&&touch)||(/Linux (?:arm|aarch)/i.test(own)&&touch));
  const chromebook=/CrOS|Chrome ?OS/i.test(ua+pf);
  const os=phone||tablet||chromebook?'':/Mac/i.test(pf)?'mac':/Linux|X11/i.test(pf)?'linux':'';
  const away=tablet||chromebook||(!phone&&!os&&/Win/i.test(pf));
  document.documentElement.classList.add(phone?'is-phone':os||away?'is-desk':'is-other');
  if(away)document.documentElement.classList.add('is-away');
  for(const a of $$('.os[data-os]'))a.classList.toggle('dose',a.dataset.os===os);
  // Behind its button the box is the second thing to do in the download field, so there it stands after the row, for the eye and the Tab key alike.
  if(away)for(const box of $$('#download .ml-box'))$('#download .dl-row').after(box);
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
