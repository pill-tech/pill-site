(function(){'use strict';
// zh.js
// /zh/ and /zh-tw/, and nothing else. It runs before the page is drawn: it names the device on <html>, so zh.css shows the right first step from the
// first frame, then sets up the controls once the page is read. If anything here fails, the name comes off again and both files stand, as without script.
//   .os-mac, .os-linux   a computer Pill runs on: its own download is the filled one
//   .os-ios, .os-android  a phone or a tablet: its own store, for someone whose hub is running already, then a link to open on a computer
//   .os-away             everything else, and anything unsure: that link alone, and both stores under it
//                        On all three the files are behind a button.
{
  const D=document.documentElement,nav=navigator,ua=nav.userAgent||'',own=nav.platform||'',pf=(nav.userAgentData&&nav.userAgentData.platform)||own,touch=nav.maxTouchPoints>1;
  // An iPad says it is a Mac, and an Android tablet asking for desktop sites says it is Linux: the touch screen (and the ARM chip) give them away.
  // HarmonyOS without Android under it cannot install the Android client either.
  const os=/OpenHarmony/i.test(ua)||/CrOS|Chrome ?OS/i.test(ua+pf)?'away'
    :/iPhone|iPad|iPod/i.test(ua+pf)||(/Mac/i.test(pf)&&touch)?'ios'
    :/Android/i.test(ua+pf)?'android'
    :/Mac/i.test(pf)?'mac'
    :/Linux|X11/i.test(pf)&&!(/Linux (?:arm|aarch)/i.test(own)&&touch)?'linux':'away';
  D.classList.add('os-'+os);

  const start=()=>{
    const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
    // What happened is told to analytics.js by a fixed name, as on the home page (`pill:track`): it is counted there, or not at all.
    const tell=(event,target)=>document.dispatchEvent(new CustomEvent('pill:track',{detail:{event,target}}));
    // A copied command is counted once it is on the clipboard, not on the press: analytics.js counts a click on anything with data-track-copy.
    const count=name=>{const i=document.createElement('i');i.hidden=true;i.dataset.trackCopy=name;document.body.append(i);i.click();i.remove()};

    // The clipboard, or where it is refused, a selected field and the browser's copy.
    const copy=async t=>{
      try{if(nav.clipboard&&window.isSecureContext){await nav.clipboard.writeText(t);return true}}catch(e){}
      const ta=document.createElement('textarea'),was=document.activeElement;
      ta.value=t;ta.className='vh';ta.readOnly=true;ta.tabIndex=-1;ta.setAttribute('aria-hidden','true');
      ta.addEventListener('copy',e=>e.stopPropagation());
      document.body.append(ta);
      let ok=false;
      try{ta.focus({preventScroll:true});ta.select();ta.setSelectionRange(0,t.length);ok=document.execCommand('copy')}catch(e){}
      ta.remove();
      if(was&&was.focus)was.focus({preventScroll:true});
      return ok;
    };
    // A button that copies: its words change for four seconds, and only once the copy worked. `box` holds the words, `failed` what to do if it did not.
    const copies=(box,button,text,done,failed)=>{
      const label=$('span',button),name=label.textContent,line=$('.say',box);
      let back=0;
      const say=(t,state)=>{line.textContent=t;line.dataset.state=state};
      return async()=>{
        clearTimeout(back);
        if(await copy(text)){
          done();label.textContent=button.dataset.done;button.classList.add('done');say(box.dataset.ok,'ok');
          back=setTimeout(()=>{label.textContent=name;button.classList.remove('done');say('','')},4000);
        }else{label.textContent=name;button.classList.remove('done');say(box.dataset.denied,'no');failed()}
      };
    };

    // The two commands. Refused, the command itself is selected, to copy by hand.
    for(const box of $$('.cmd')){
      const code=$('code',box),button=$('button',box);
      button.addEventListener('click',copies(box,button,code.textContent,()=>count(box.dataset.cmd==='cli'?'install_sh':'brew'),()=>{
        code.focus({preventScroll:true});getSelection().selectAllChildren(code);
      }));
    }

    // The link to a computer, in the hero and in the download section.
    for(const box of $$('.away')){
      const slot=box.dataset.slot,button=$('.away-copy',box),share=$('.away-share',box),url=$('.away-url',box),more=$('.more',box);
      const run=copies(box,button,box.dataset.url,()=>{url.hidden=true;tell('copy',slot+':download_link')},()=>{
        tell('handoff',slot+':copy-error');url.hidden=false;url.focus({preventScroll:true});url.select();url.scrollIntoView({block:'nearest'});
      });
      button.addEventListener('click',run);
      url.addEventListener('focus',()=>url.select());
      // Sharing is offered only where the device can. Closing its sheet is an answer, not an error; any other failure copies the link instead.
      if(typeof nav.share==='function'){
        share.hidden=false;
        share.addEventListener('click',async()=>{
          try{await nav.share({title:box.dataset.title,text:box.dataset.text,url:box.dataset.url});tell('handoff',slot+':shared')}
          catch(e){if(!e||e.name!=='AbortError')run()}
        });
      }
      if(more)more.addEventListener('click',()=>{
        const on=$('#'+more.getAttribute('aria-controls')).classList.toggle('open');
        more.setAttribute('aria-expanded',String(on));
      });
    }

    // What comes first for this device comes first to the eye (zh.css) and to the Tab key alike: a Linux computer's own button, and a phone's store.
    if(os==='linux')for(const files of $$('.files'))files.prepend($('.pkg',files));
    if(os==='ios'||os==='android'){$('.act').prepend($('.phone'));$('.dl').prepend($('.dl-phone'))}

    // The six Linux packages stand open in the download section for a Linux computer, and for a visit that arrives at them.
    const packages=$('#linux-packages'),arrive=()=>{if(os==='linux'||location.hash==='#linux-packages')packages.open=true};
    addEventListener('hashchange',arrive);
    arrive();

    // The bar: light or dark for this visit only (kept in memory, never stored), and on a narrow window the sheet behind #menu.
    const bar=$('.top'),theme=$('#theme'),menu=$('#menu'),sheet=$('#sheet'),dark=matchMedia('(prefers-color-scheme: dark)');
    theme.addEventListener('click',()=>{D.dataset.theme=(D.dataset.theme||(dark.matches?'dark':'light'))==='dark'?'light':'dark'});
    const show=open=>{bar.classList.toggle('open',open);menu.setAttribute('aria-expanded',String(open))},isOpen=()=>bar.classList.contains('open');
    menu.addEventListener('click',()=>{const open=!isOpen();show(open);if(open)$('a',sheet).focus()});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isOpen()){show(false);menu.focus()}});
    document.addEventListener('click',e=>{if(isOpen()&&!menu.contains(e.target))show(false)});
    bar.addEventListener('focusout',e=>{if(e.relatedTarget&&!bar.contains(e.relatedTarget))show(false)});
    matchMedia('(min-width:1000px)').addEventListener('change',()=>show(false));

    // The change runs from the first thread to the inbox once, as it comes into view. It is drawn whole until then only for whoever cannot see it start:
    // without this script, with reduced motion, or already on screen, it simply stands.
    if('IntersectionObserver' in window&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      const seen=new IntersectionObserver(list=>{for(const e of list)if(e.isIntersecting){e.target.classList.remove('wait');seen.unobserve(e.target)}},{threshold:.6});
      for(const lane of $$('.lane'))if(lane.getBoundingClientRect().top>innerHeight){lane.classList.add('wait');seen.observe(lane)}
    }
    D.classList.add('ready');
  };
  const safe=()=>{try{start()}catch(e){D.classList.remove('os-'+os,'ready');setTimeout(()=>{throw e})}};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',safe);else safe();
}

})();
