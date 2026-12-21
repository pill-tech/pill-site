// The download for this machine is the filled one, in the hero and in the download field; it is written as macOS, so only Linux moves it.
// A phone (iPhone, iPod, an Android phone) cannot run Pill: there the hero adds the link to send yourself (.ml-box, send-link.js).
// A tablet and a computer never get it: an iPad (or an iPad that says it is a Mac) and ChromeOS count as desks, as do Mac, Linux and Windows.
// Without this script, a phone-sized window that is not a known desk gets the link by width alone (site.css).
{
  const ua=navigator.userAgent||'',pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const phone=/iPhone|iPod/i.test(ua)||(/Android/i.test(ua)&&/Mobile/i.test(ua));
  const desk=!phone&&(/Mac|Linux|X11|CrOS|Chrome OS|Win/i.test(pf)||/CrOS|iPad/i.test(ua));
  document.documentElement.classList.add(phone?'is-phone':desk?'is-desk':'is-other');
  if(!phone&&/Linux|X11/i.test(pf)&&!/Android/i.test(ua))for(const a of $$('.os[data-os]'))a.classList.toggle('dose',a.dataset.os==='linux');
}
