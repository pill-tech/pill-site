// The phone's first step (.ml-box, in the hero, on phones only): email yourself the download link, or share it, or copy it.
// The address goes once to POST /a/send-link (workers/site-analytics, src/email.ts), which sends it through Resend and keeps nothing of it.
// Where the visitor came from is read from the tab's attribution (sessionStorage pill_attr, analytics.js), as every other count is.
{
  const LINK='https://pill.dev/#download';
  const canShare=typeof navigator.share==='function',shareText=canShare?'Share link':'Copy link';
  // Set a button's words and leave its icon: the words are its <span> where it has one. The share button shows only its icon,
  // so its words are also its accessible name and its tooltip.
  const label=(b,t)=>{const s=b.querySelector('span');(s||b).textContent=t;if(b.hasAttribute('aria-label')){b.setAttribute('aria-label',t);b.title=t}};
  const attr=()=>{try{const a=JSON.parse(sessionStorage.getItem('pill_attr')||'null');return a&&typeof a==='object'?a:{}}catch{return {}}};
  // The same names analytics.js sends, so the Worker counts a sent link the way it counts the rest.
  const ua=navigator.userAgent||'',pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const os=/iPhone|iPad|iPod/.test(ua)||(/Mac/.test(pf)&&navigator.maxTouchPoints>1)?'ios':/Android/.test(ua)?'android':/Win/.test(pf)?'windows':/Mac/.test(pf)?'mac':/Linux|X11|CrOS|Chrome OS/.test(pf)||/CrOS/.test(ua)?'linux':'other';
  const theme=()=>{const t=document.documentElement.getAttribute('data-theme');return t==='dark'||t==='light'?t:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'};
  const viewport=()=>{const x=innerWidth||0;return !x?'unknown':x<640?'phone':x<1024?'tablet':'desktop'};
  // A plain check before anything is sent: one @, no spaces, a dot in the domain. The Worker checks it properly.
  const valid=e=>e.length<=254&&/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(e);
  const BAD='Enter a valid email address.',FALLBACK='Could not send right now. Use the link button instead.';

  for(const box of $$('.send-link')){
    const form=$('form[data-send-link]',box),input=$('.ml-in',box),go=$('.ml-go',box),share=$('[data-share-link]',box),msg=$('.ml-msg',box);
    if(!form||!input||!go||!msg)continue;
    const source=form.dataset.sendLink,goText=go.textContent.trim();
    // The line is always rendered, so a screen reader hears each change to it; only its words change.
    const say=(t,state)=>{msg.textContent=t||'';msg.dataset.state=state||''};
    // A bad address is marked on the field and described by the line, until the field changes or a send works.
    if(!msg.id)msg.id='ml-msg-'+source;
    const invalid=on=>{if(on){input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby',msg.id)}
      else{input.removeAttribute('aria-invalid');input.removeAttribute('aria-describedby')}};
    input.addEventListener('input',()=>invalid(false));

    // Share where the phone has a share sheet; copy where it does not, or where sharing fails for any reason but the visitor's own cancel.
    if(share){
      if(canShare){
        label(share,shareText);
        share.removeAttribute('data-track-copy');
        share.setAttribute('data-track','cta:'+share.dataset.shareLink+'-share-link');
      }
      let back=0;
      const copied=()=>{label(share,'Link copied');share.dataset.copied='true';say('Link copied. Paste it on your computer.','ok');clearTimeout(back);
        back=setTimeout(()=>{label(share,shareText);delete share.dataset.copied;if(msg.dataset.state==='ok'&&/^Link copied/.test(msg.textContent))say('')},2500)};
      share.addEventListener('click',async()=>{
        if(canShare){
          try{await navigator.share({title:'Pill for Mac or Linux',text:'Download Pill for Mac or Linux',url:LINK});return}
          catch(e){if(e&&e.name==='AbortError')return}
        }
        if(await copy(LINK))copied();else say('Could not copy. The link is '+LINK,'err');
      });
    }

    let busy=false;
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(busy)return;
      const email=input.value.trim();
      if(!valid(email)){say(BAD,'err');invalid(true);input.focus();return}
      busy=true;
      const a=attr();
      const body={email,source,hp:(form.elements.hp&&form.elements.hp.value)||'',path:location.pathname,
        ref:a.ref,utm_source:a.utm_source,utm_medium:a.utm_medium,utm_campaign:a.utm_campaign,os,theme:theme(),viewport:viewport()};
      form.setAttribute('aria-busy','true');input.disabled=go.disabled=true;label(go,'Sending…');say('');
      let ok=false,error='',status=0;
      try{
        const r=await fetch('/a/send-link',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
          signal:typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(15000):undefined});
        status=r.status;
        let j=null;try{j=await r.json()}catch{}
        ok=r.ok&&!!j&&j.ok===true;
        if(!ok&&j&&typeof j.error==='string')error=j.error;
      }catch{}
      busy=false;form.removeAttribute('aria-busy');input.disabled=go.disabled=false;label(go,goText);
      // After a send the focus waits on the button, not the field, so a phone does not raise its keyboard again.
      if(ok){input.value='';invalid(false);say('Sent. Check your email for the download link.','ok');go.focus();return}
      // Only words the visitor can act on are shown as the Worker wrote them: a bad address, or too many sends.
      // Anything else (403, 413, another 400, 5xx, no answer) gets the fallback. The button beside the send shows only its icon,
      // so a Worker's own words that name it ("Try Copy link instead.") are said the way the fallback says them.
      const bad=status===400&&error===BAD;
      if(bad)invalid(true);
      say((bad||(status===429&&error)?error:FALLBACK).replace('Try Copy link instead.','Use the link button instead.'),'err');
      // Disabling the field during the send dropped the focus: it goes back to the field.
      input.focus();
    });
  }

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
