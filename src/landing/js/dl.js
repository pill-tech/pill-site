// The download for this machine is the filled one, in the hero and in the download field; it is written as macOS, so only Linux moves it.
// A phone or a tablet runs neither: there both rows stay as written.
{
  const ua=navigator.userAgent,pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const phone=/iPhone|iPad|iPod|Android/i.test(ua)||(/Mac/i.test(pf)&&navigator.maxTouchPoints>1);
  if(!phone&&!/Mac/i.test(pf)&&/Linux|X11/i.test(pf))for(const a of $$('.os[data-os]'))a.classList.toggle('dose',a.dataset.os==='linux');
}
