// pill.dev analytics (workers/site-analytics): first-party; no cookies, localStorage or fingerprinting.
// Attribution: the tab's sessionStorage. Copies send a label, never the text.
(function(){'use strict';
var w=window,d=document,D=d.documentElement,l=location,n=navigator,EP='/a/e',KEY='pill_attr',IG='pill_ignore',CT='text/plain;charset=UTF-8',dbg=!!w.__PILL_ANALYTICS_DEBUG__;
// Only https://pill.dev sends: no previews, local copies or webdriver.
if(w.__pillAnalytics||n.webdriver===true||!dbg&&(l.protocol!=='https:'||l.hostname!=='pill.dev'))return;w.__pillAnalytics=1;
function on(t,e,f,o){t.addEventListener(e,f,o)}
function at(e,a){return e.getAttribute(a)}
function ss(k,v){try{var t=sessionStorage;return v==null?t.getItem(k):t.setItem(k,v)}catch(e){}}

// ?pill_ignore=1 mutes the tab, =0 unmutes. A utm_source, ref or src tag restarts attribution.
var A=null,q=new URLSearchParams(l.search),s=q.get('utm_source')||q.get('ref')||q.get('src'),ig=q.get(IG);
if(ig==='1'||ig==='0')ss(IG,ig);
try{A=JSON.parse(ss(KEY)||'null')}catch(e){}
if(!A||typeof A!=='object'||s){
  A={};if(s)A.utm_source=s.slice(0,64);
  ['utm_medium','utm_campaign'].forEach(function(k){var v=q.get(k);if(v)A[k]=v.slice(0,64)});
  try{var r=d.referrer&&new URL(d.referrer).hostname;if(r&&r!==l.hostname)A.ref=r}catch(e){}
  ss(KEY,JSON.stringify(A));
}
// utm_* and pill_ignore leave the address bar; the rest stays.
var U=['utm_source','utm_medium','utm_campaign'],X=U.concat(IG);
if(X.some(function(k){return q.has(k)}))try{
  X.forEach(function(k){q.delete(k)});
  var qs=q.toString();if(w.history&&history.replaceState)history.replaceState(history.state,'',l.pathname+(qs?'?'+qs:'')+l.hash);
}catch(e){}
if(ss(IG)==='1')return;

var mm=function(m){return !!(w.matchMedia&&w.matchMedia(m).matches)};
var pf=(n.userAgentData&&n.userAgentData.platform)||n.platform||'',ua=n.userAgent||'';
var OS=/iPhone|iPad|iPod/.test(ua)||(/Mac/.test(pf)&&n.maxTouchPoints>1)?'ios':/Android/.test(ua)?'android':/Win/.test(pf)?'windows':/Mac/.test(pf)?'mac':/Linux|X11|CrOS|Chrome OS/.test(pf)||/CrOS/.test(ua)?'linux':'other';
function theme(){var t=at(D,'data-theme');return t==='dark'||t==='light'?t:mm('(prefers-color-scheme: dark)')?'dark':'light'}
function vp(){var x=w.innerWidth||0;return !x?'unknown':x<640?'phone':x<1024?'tablet':'desktop'}

function send(e,o){
  var b={event:e,path:l.pathname,theme:theme(),viewport:vp(),os:OS},k;
  for(k in A)b[k]=A[k];for(k in o)b[k]=o[k];
  var s=JSON.stringify(b);if(dbg&&w.console)console.debug('pill analytics',b);
  try{if(n.sendBeacon&&n.sendBeacon(EP,new Blob([s],{type:CT})))return}catch(x){}
  try{w.fetch(EP,{method:'POST',body:s,keepalive:true,credentials:'omit',headers:{'Content-Type':CT}}).catch(function(){})}catch(x){}
}

// A prerendered page counts once shown.
var t0=0;
function start(){send('pageview');if(d.visibilityState!=='hidden')t0=Date.now()}
if(d.prerendering)on(d,'prerenderingchange',start,{once:true});else start();

// Scroll depth 25/50/75/100, once each.
var hit={},tick=0;
function depth(){tick=0;var max=D.scrollHeight-w.innerHeight;if(max<=0)return;
  var y=w.scrollY||D.scrollTop,p=Math.min(100,100*y/max);if(max-y<=2)p=100;
  [25,50,75,100].forEach(function(m){if(p>=m&&!hit[m]){hit[m]=1;send('scroll',{value:m})}})}
on(w,'scroll',function(){if(!tick){tick=1;if(w.requestAnimationFrame)w.requestAnimationFrame(depth);else setTimeout(depth,100)}},{passive:true});

// Engaged time: each visible 1s+ stretch, sent on hide or leave.
function away(){if(!t0)return;var ms=Date.now()-t0;t0=0;if(ms>=1000)send('engaged',{engaged_ms:ms})}
on(d,'visibilitychange',function(){if(d.visibilityState==='hidden')away();else if(!t0&&!d.prerendering)t0=Date.now()});
on(w,'pagehide',away);

function label(t,el){t=String(t||'');
  if(/install\.sh|curl\b.*pill\.dev/.test(t))return 'install_sh';
  if(/\bbrew\s+install\b/.test(t))return 'brew';
  if(/^\s*(\$\s*)?pill(\s|$)/m.test(t))return 'pill_cli';
  return el&&el.closest&&el.closest('pre,code')?'code_snippet':'text'}
on(d,'copy',function(){var g=w.getSelection&&w.getSelection(),a=g&&g.anchorNode;
  send('copy',{target:label(g,a&&(a.nodeType===1?a:a.parentElement))})});

var DEMO='#pause,#reset,#jump,#g-rel,#g-post,[data-demo-track]',DL='#dl,#dl2,#dl3,a[href^="/dl/"]';
function dlName(el){var h=at(el,'href')||'',m=/^\/dl\/([a-z0-9-]+)/i.exec(h),t=(el.textContent||'').toLowerCase();
  return (el.id||'dl')+':'+(m?m[1].toLowerCase():/linux/.test(t)?'linux':/mac/.test(t)?'mac':/^#/.test(h)?'get':'other')}
function carry(a){try{var u=new URL(a.href,l.href);if(u.origin!==l.origin||u.pathname.indexOf('/dl/')!==0)return;
  ['ref'].concat(U).forEach(function(k){if(A[k]&&!u.searchParams.has(k))u.searchParams.set(k,A[k])});
  a.href=u.pathname+u.search+u.hash}catch(x){}}

on(d,'click',function(e){var t=e.target,el;if(!t||!t.closest)return;
  if((el=t.closest('[data-copy],[data-track-copy]'))){var c=at(el,'data-track-copy');
    return send('copy',{target:c?c:label(at(el,'data-copy')||el.textContent,el)})}
  if((el=t.closest(DEMO)))return send('demo',{target:at(el,'data-demo-track')||el.id});
  if((el=t.closest(DL))){carry(el);return send('click',{target:dlName(el)})}
  // A named way out (footer:discord) counts by its name, never by where it goes.
  if((el=t.closest('[data-outbound]')))return send('outbound',{target:at(el,'data-outbound')});
  if((el=t.closest('[data-track]'))){if(el.matches&&el.matches('a[href]'))carry(el);
    // A FAQ <summary> counts when it opens.
    if(el.matches&&el.matches('summary')&&el.parentElement&&el.parentElement.open)return;
    return send('click',{target:at(el,'data-track')})}
  if((el=t.closest('a[href]'))){var u;try{u=new URL(el.href,l.href)}catch(x){return}
    if(u.protocol==='mailto:')return send('outbound',{target:'mailto'});
    if((u.protocol==='https:'||u.protocol==='http:')&&u.host!==l.host)
      send('outbound',{target:u.hostname.replace(/^www\./,'')+u.pathname.split('/').slice(0,3).join('/').replace(/\/$/,'')})}
},true);
// A new-tab open of /dl/ (middle-click, context menu, long-press) has no click: carry on press; a middle auxclick counts.
function opn(t){var el=t&&t.closest&&(t.closest(DL)||t.closest('[data-track]'));return el&&(el.matches(DL)||el.matches('a[href]'))&&el}
['mousedown','contextmenu'].forEach(function(v){on(d,v,function(e){var el=opn(e.target);if(el)carry(el)},true)});
on(d,'auxclick',function(e){var t=e.target,m=e.button===1&&t&&t.closest,el=m&&t.closest(DL);if(el){carry(el);send('click',{target:dlName(el)})}
  else if((el=m&&t.closest('[data-outbound]')))send('outbound',{target:at(el,'data-outbound')})},true);

// How a copy, share, send or the film turned out (send-link.js, film.js): these fixed names only.
var R={click:/^cta:(hero|download)-email-submit$/,copy:/^(hero|download):download_link$/,demo:/^film:(playing|ended)$/,
  handoff:/^(hero|download):(shared|copy-error|send-error)$/};
on(d,'pill:track',function(e){var x=e.detail||{},r=R.hasOwnProperty(x.event)&&R[x.event];if(r&&r.test(x.target))send(x.event,{target:x.target})});

// data-demo-change (the dial) sends name:value once per new value.
var was={};
on(d,'change',function(e){var t=e.target,el=t&&t.closest&&t.closest('[data-demo-change]');if(!el)return;
  var k=at(el,'data-demo-change'),v=k+':'+el.value;if(was[k]===v)return;was[k]=v;send('demo',{target:v})},true);
})();
