// The way from a device Pill does not run on to a computer it does (.ml-box, in the hero and in the download field): email yourself the
// download link, copy it, or share it. A phone sees the box; a tablet, a Windows PC and a Chromebook open it (dl.js, site.css).
// The address goes once to POST /a/send-link (workers/site-analytics, src/email.ts), which sends it through Resend and keeps nothing of it.
// Where the visitor came from is read from the tab's attribution (sessionStorage pill_attr, analytics.js), as every other count is.
// What happened is told to analytics.js as a fixed name (`pill:track`): it is counted there or, if that script is not running, not at all.
{
  // A link that is passed on says only that it was copied or shared: never by whom, or where they came from.
  const link=how=>'https://pill.dev/?utm_source=handoff&utm_medium=link&utm_campaign='+how+'#download';
  const tell=(event,target)=>document.dispatchEvent(new CustomEvent('pill:track',{detail:{event,target}}));
  const label=(b,t)=>{$('span',b).textContent=t};
  const attr=()=>{try{const a=JSON.parse(sessionStorage.getItem('pill_attr')||'null');return a&&typeof a==='object'?a:{}}catch{return {}}};
  // The same names analytics.js sends, so the Worker counts a sent link the way it counts the rest.
  const ua=navigator.userAgent||'',pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const os=/iPhone|iPad|iPod/.test(ua)||(/Mac/.test(pf)&&navigator.maxTouchPoints>1)?'ios':/Android/.test(ua)?'android':/Win/.test(pf)?'windows':/Mac/.test(pf)?'mac':/Linux|X11|CrOS|Chrome OS/.test(pf)||/CrOS/.test(ua)?'linux':'other';
  const theme=()=>{const t=document.documentElement.getAttribute('data-theme');return t==='dark'||t==='light'?t:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'};
  const viewport=()=>{const x=innerWidth||0;return !x?'unknown':x<640?'phone':x<1024?'tablet':'desktop'};
  // The Worker's own rules (validEmail in workers/site-analytics/src/email.ts), so what it would refuse is put right here, before
  // anything is sent or counted. test/analytics-js.test.ts holds the two together, address by address.
  const valid=e=>{
    const at=e.lastIndexOf('@'),local=e.slice(0,at),domain=e.slice(at+1),labels=domain.split('.');
    return e.length<=254&&at>0&&local.length<=64&&domain.length<=253&&labels.length>1
      &&/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)
      &&labels.every(l=>/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(l))
      &&/^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/.test(labels[labels.length-1]);
  };
  const BAD='Enter a valid email address.',FAILED='Couldn’t send. Copy the link instead.';
  // One send at a time, whichever box asks.
  let busy=false;

  for(const box of $$('.send-link')){
    const slot=box.dataset.slot,open=$('.ml-open',box),form=$('.ml-form',box),input=$('.ml-in',box),go=$('.ml-go',box);
    const copyBtn=$('.ml-copy',box),share=$('.ml-share',box),url=$('.ml-url',box),msg=$('.ml-msg',box),note=$('.ml-note',box);
    // The line is always rendered, so a screen reader hears each change to it; only its words change.
    const say=(t,state)=>{msg.textContent=t||'';msg.dataset.state=state||''};
    // A bad address is marked on the field and described by the line, until the field changes or a send works.
    const invalid=on=>{if(on)input.setAttribute('aria-invalid','true');else input.removeAttribute('aria-invalid');
      input.setAttribute('aria-describedby',on?msg.id:note.id)};
    input.addEventListener('input',()=>{if(input.hasAttribute('aria-invalid')){invalid(false);say('')}});

    // Opening the box leaves the focus on its button: no field takes it, so no keyboard comes up unasked. In a short window the card opens under
    // the fold, so the page moves up by as much as it takes to show it, and where it is already in sight, not at all.
    open.addEventListener('click',()=>{
      const on=box.classList.toggle('open');open.setAttribute('aria-expanded',String(on));
      if(on)$('.ml-panel',box).scrollIntoView({block:'nearest'});
    });

    let back=0;
    // A link on the clipboard says "copy", whichever button put it there.
    const copyLink=async()=>{
      if(await copy(link('copy'))){
        tell('copy',slot+':download_link');
        url.hidden=true;label(copyBtn,'Copied');copyBtn.dataset.copied='true';say('Paste it on your computer.','ok');clearTimeout(back);
        back=setTimeout(()=>{label(copyBtn,'Copy link');delete copyBtn.dataset.copied;if(msg.textContent==='Paste it on your computer.')say('')},4000);
        return;
      }
      // The clipboard said no: the address itself, short enough to type, selected and ready to be copied by hand.
      tell('handoff',slot+':copy-error');
      say('Couldn’t copy. Select and copy this link.','err');
      url.hidden=false;url.focus({preventScroll:true});url.setSelectionRange(0,url.value.length);url.scrollIntoView({block:'nearest'});
    };
    copyBtn.addEventListener('click',copyLink);
    url.addEventListener('focus',()=>url.setSelectionRange(0,url.value.length));

    // Sharing is offered only where the device can. Closing its sheet is an answer, not an error; any other failure copies the link instead.
    if(typeof navigator.share==='function'){
      share.hidden=false;
      share.addEventListener('click',async()=>{
        try{await navigator.share({title:'Pill for Mac or Linux',text:'Download Pill for Mac or Linux',url:link('share')});tell('handoff',slot+':shared')}
        catch(e){if(!e||e.name!=='AbortError')copyLink()}
      });
    }

    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(busy)return;
      const email=input.value.trim();
      if(!valid(email)){say(BAD,'err');invalid(true);input.focus();return}
      busy=true;
      tell('click','cta:'+slot+'-email-submit');
      const a=attr();
      const body={email,source:slot,hp:form.elements.hp.value,path:location.pathname,
        ref:a.ref,utm_source:a.utm_source,utm_medium:a.utm_medium,utm_campaign:a.utm_campaign,os,theme:theme(),viewport:viewport()};
      // Held, not disabled: a disabled control drops the focus, and `busy` already refuses a second press.
      form.setAttribute('aria-busy','true');input.readOnly=true;go.setAttribute('aria-disabled','true');label(go,'Sending…');say('');
      let ok=false,error='',status=0;
      try{
        const r=await fetch('/a/send-link',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
          signal:typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(15000):undefined});
        status=r.status;
        let j=null;try{j=await r.json()}catch{}
        ok=r.ok&&!!j&&j.ok===true;
        if(!ok&&j&&typeof j.error==='string')error=j.error;
      }catch{}
      busy=false;form.removeAttribute('aria-busy');input.readOnly=false;go.removeAttribute('aria-disabled');label(go,'Email me the link');
      // The focus goes to a button, never to the field, so a phone's keyboard goes away and stays away.
      if(ok){input.value='';invalid(false);say('Sent. Open the email on your computer.','ok');go.focus({preventScroll:true});return}
      // Every counted try ends as an accepted email (the Worker counts it) or as this, whatever the reason.
      tell('handoff',slot+':send-error');
      // The Worker says no to the address itself: that is the field's to put right.
      if(status===400&&error===BAD){say(BAD,'err');invalid(true);input.focus();return}
      // Too many sends says when to try again, in the Worker's own words. Anything else (403, 413, 5xx, no answer) has one way on: the button beside it.
      say(status===429&&error?error:FAILED,'err');
      copyBtn.focus({preventScroll:true});
    });
  }
  // Every button in both boxes works from here on, so now they may be seen (site.css). If this script never arrives, or stops before this line,
  // the page keeps both files where the box would stand.
  document.documentElement.classList.add('can-send');
  const shown=e=>getComputedStyle(e).display!=='none';
  // The box has taken the hero's row, and the phone's own store with it. Someone whose Pill already runs is here for that one, so where the store
  // is out (#hero-ios) its link comes down to the line under the box. It is the same link, not another, so it is counted as it was.
  const app=$('.hero-app'),store=$('#hero-'+os);
  if(store&&!shown($('.hero .dl-row'))){app.append(store);app.hidden=false}
  // In the download field the stores stand over "Desktop downloads" wherever that name is shown (site.css), so the Tab key and a screen reader meet
  // them there too. Where the device is not known the width alone decides, so this follows the window both ways. Whichever half holds the focus
  // stays where it is and the other one moves past it: an element that is moved loses the focus.
  const files=$('#download .dl-files'),row=files.parentElement,stores=$$('#download .dl-store'),rest=[...row.children].filter(e=>!stores.includes(e));
  const order=()=>{
    const first=shown(files);
    if(first===(row.firstElementChild===stores[0]))return;
    const held=stores.includes(document.activeElement);
    row[first===held?'append':'prepend'](...(held?rest:stores));
  };
  order();
  matchMedia('(max-width:599px)').addEventListener('change',order);

  // The clipboard, or where it is refused, a selected field and the browser's copy. That copy is not counted again as text copied from the page.
  async function copy(t){
    try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(t);return true}}catch{}
    const ta=document.createElement('textarea');
    ta.value=t;ta.className='vh';ta.setAttribute('readonly','');ta.setAttribute('aria-hidden','true');ta.tabIndex=-1;
    ta.addEventListener('copy',e=>e.stopPropagation());
    const was=document.activeElement;
    document.body.append(ta);
    let ok=false;
    try{ta.focus({preventScroll:true});ta.select();ta.setSelectionRange(0,t.length);ok=document.execCommand('copy')}catch{}
    ta.remove();
    if(was&&was.focus)was.focus({preventScroll:true});
    return ok;
  }
}
