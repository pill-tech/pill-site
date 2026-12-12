// The download you are offered is named for the machine you are on. Anywhere else the label stays as written.
{
  const ua=navigator.userAgent,pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const phone=/iPhone|iPad|iPod|Android/i.test(ua)||(/Mac/i.test(pf)&&navigator.maxTouchPoints>1);
  const os=phone?'':/Mac/i.test(pf)?'macOS':/Linux|X11/i.test(pf)?'Linux':'';
  if(os)for(const n of $$('[data-dl]'))n.textContent='Download for '+os;
  // A phone or a tablet cannot run it, so there the first step is a link to send yourself. The page says the same by width alone, without this.
  document.documentElement.classList.add(phone?'phone':os?'desk':'other');
  // In the download sentence the red name is this machine's. It is written with macOS red, so only Linux moves it.
  if(os==='Linux')for(const a of $$('.take .os[data-os]'))a.classList.toggle('dose',a.dataset.os==='linux');
}
