// The download for this machine is the filled one; it is written as macOS, so only Linux moves it.
// A phone or a tablet cannot run Pill: there the link to send yourself (.ml-box) is shown at any width. The page says the same by width alone, without this.
{
  const ua=navigator.userAgent,pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const phone=/iPhone|iPad|iPod|Android/i.test(ua)||(/Mac/i.test(pf)&&navigator.maxTouchPoints>1);
  const os=phone?'':/Mac/i.test(pf)?'mac':/Linux|X11/i.test(pf)?'linux':'';
  document.documentElement.classList.add(phone?'is-phone':os?'is-desk':'is-other');
  if(os==='linux')for(const a of $$('#download .os[data-os]'))a.classList.toggle('dose',a.dataset.os==='linux');
}
