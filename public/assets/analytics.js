// pill.dev analytics (workers/site-analytics): first-party, no cookies, no localStorage, no fingerprinting.
// Attribution lives in this tab's sessionStorage; copies send a label, never the text.
(function(){'use strict';
var w=window,d=document,l=location,n=navigator,EP='/a/e',KEY='pill_attr';
if(w.__pillAnalytics)return;w.__pillAnalytics=1;
var dbg=!!w.__PILL_ANALYTICS_DEBUG__;
if(!dbg&&(l.protocol!=='https:'||/^(localhost|127\.|\[::1\]$)|\.localhost$/.test(l.hostname)))return;

// A tagged load (utm_source, ref or src) starts attribution afresh; an untagged one keeps the tab's.
var A=null,q=new URLSearchParams(l.search),s=q.get('utm_source')||q.get('ref')||q.get('src');
try{A=JSON.parse(sessionStorage.getItem(KEY)||'null')}catch(e){}
if(!A||typeof A!=='object'||s){
  A={};if(s)A.utm_source=s.slice(0,64);
  ['utm_medium','utm_campaign'].forEach(function(k){var v=q.get(k);if(v)A[k]=v.slice(0,64)});
  try{var r=d.referrer&&new URL(d.referrer).hostname;if(r&&r!==l.hostname)A.ref=r}catch(e){}
  try{sessionStorage.setItem(KEY,JSON.stringify(A))}catch(e){}
}
// Then utm_* leave the address bar; other params and the #part stay.
var U=['utm_source','utm_medium','utm_campaign'];
if(U.some(function(k){return q.has(k)}))try{
  U.forEach(function(k){q.delete(k)});
  var qs=q.toString();if(w.history&&history.replaceState)history.replaceState(history.state,'',l.pathname+(qs?'?'+qs:'')+l.hash);
}catch(e){}

var mm=function(m){return !!(w.matchMedia&&w.matchMedia(m).matches)};
var pf=(n.userAgentData&&n.userAgentData.platform)||n.platform||'',ua=n.userAgent||'';
var OS=/iPhone|iPad|iPod/.test(ua)||(/Mac/.test(pf)&&n.maxTouchPoints>1)?'ios':/Android/.test(ua)?'android':/Win/.test(pf)?'windows':/Mac/.test(pf)?'mac':/Linux|X11|CrOS|Chrome OS/.test(pf)||/CrOS/.test(ua)?'linux':'other';
function theme(){var t=d.documentElement.getAttribute('data-theme');return t==='dark'||t==='light'?t:mm('(prefers-color-scheme: dark)')?'dark':'light'}
function vp(){var x=w.innerWidth||0;return !x?'unknown':x<640?'phone':x<1024?'tablet':'desktop'}

function send(e,o){
  var b={event:e,path:l.pathname,theme:theme(),viewport:vp(),os:OS},k;
  for(k in A)b[k]=A[k];for(k in o)b[k]=o[k];
  var s=JSON.stringify(b);if(dbg&&w.console)console.debug('pill analytics',b);
  try{if(n.sendBeacon&&n.sendBeacon(EP,new Blob([s],{type:'text/plain;charset=UTF-8'})))return}catch(x){}
  try{w.fetch(EP,{method:'POST',body:s,keepalive:true,credentials:'omit',headers:{'Content-Type':'text/plain;charset=UTF-8'}}).catch(function(){})}catch(x){}
}

// A prerendered page counts once shown.
var t0=0;
function start(){send('pageview');if(d.visibilityState!=='hidden')t0=Date.now()}
if(d.prerendering)d.addEventListener('prerenderingchange',start,{once:true});else start();

// Scroll depth 25/50/75/100, once each.
var hit={},tick=0;
function depth(){tick=0;var h=d.documentElement,max=h.scrollHeight-w.innerHeight;if(max<=0)return;
  var p=Math.min(100,100*(w.scrollY||h.scrollTop)/max);if(max-(w.scrollY||h.scrollTop)<=2)p=100;
  [25,50,75,100].forEach(function(m){if(p>=m&&!hit[m]){hit[m]=1;send('scroll',{value:m})}})}
w.addEventListener('scroll',function(){if(!tick){tick=1;if(w.requestAnimationFrame)w.requestAnimationFrame(depth);else setTimeout(depth,100)}},{passive:true});

// Engaged time: each visible stretch of 1s+, sent on hide or leave.
function away(){if(!t0)return;var ms=Date.now()-t0;t0=0;if(ms>=1000)send('engaged',{engaged_ms:ms})}
d.addEventListener('visibilitychange',function(){if(d.visibilityState==='hidden')away();else if(!t0&&!d.prerendering)t0=Date.now()});
w.addEventListener('pagehide',away);

function label(t,el){t=String(t||'');
  if(/install\.sh|curl\b.*pill\.dev/.test(t))return 'install_sh';
  if(/\bbrew\s+install\b/.test(t))return 'brew';
  if(/^\s*(\$\s*)?pill(\s|$)/m.test(t))return 'pill_cli';
  return el&&el.closest&&el.closest('pre,code')?'code_snippet':'text'}
d.addEventListener('copy',function(){var g=w.getSelection&&w.getSelection(),a=g&&g.anchorNode;
  send('copy',{target:label(g,a&&(a.nodeType===1?a:a.parentElement))})});

var DEMO='#pause,#reset,#jump,#g-rel,#g-post,[data-demo-track]',DL='#dl,#dl2,#dl3,a[href^="/dl/"]';
function dlName(el){var h=el.getAttribute('href')||'',m=/^\/dl\/([a-z0-9-]+)/i.exec(h),t=(el.textContent||'').toLowerCase();
  return (el.id||'dl')+':'+(m?m[1].toLowerCase():/linux/.test(t)?'linux':/mac/.test(t)?'mac':/^#/.test(h)?'get':'other')}
function carry(a){try{var u=new URL(a.href,l.href);if(u.origin!==l.origin||u.pathname.indexOf('/dl/')!==0)return;
  ['ref'].concat(U).forEach(function(k){if(A[k]&&!u.searchParams.has(k))u.searchParams.set(k,A[k])});
  a.href=u.pathname+u.search+u.hash}catch(x){}}

d.addEventListener('click',function(e){var t=e.target,el;if(!t||!t.closest)return;
  if((el=t.closest('[data-copy],[data-track-copy]'))){var c=el.getAttribute('data-track-copy');
    return send('copy',{target:c?c:label(el.getAttribute('data-copy')||el.textContent,el)})}
  if((el=t.closest(DEMO)))return send('demo',{target:el.getAttribute('data-demo-track')||el.id});
  if((el=t.closest(DL))){carry(el);return send('click',{target:dlName(el)})}
  if((el=t.closest('[data-track]'))){if(el.matches&&el.matches('a[href]'))carry(el);
    // A FAQ <summary> counts when it opens.
    if(el.matches&&el.matches('summary')&&el.parentElement&&el.parentElement.open)return;
    return send('click',{target:el.getAttribute('data-track')})}
  if((el=t.closest('a[href]'))){var u;try{u=new URL(el.href,l.href)}catch(x){return}
    if(u.protocol==='mailto:')return send('outbound',{target:'mailto'});
    if((u.protocol==='https:'||u.protocol==='http:')&&u.host!==l.host)
      send('outbound',{target:u.hostname.replace(/^www\./,'')+u.pathname.split('/').slice(0,3).join('/').replace(/\/$/,'')})}
},true);

// data-demo-change controls (the dial) send name:value once per new value.
var was={};
d.addEventListener('change',function(e){var t=e.target,el=t&&t.closest&&t.closest('[data-demo-change]');if(!el)return;
  var k=el.getAttribute('data-demo-change'),v=k+':'+el.value;if(was[k]===v)return;was[k]=v;send('demo',{target:v})},true);
})();
