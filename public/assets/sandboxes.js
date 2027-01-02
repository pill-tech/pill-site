(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// sandboxes.js
// The sandbox field report's live parts. Without this script every number is there and still: the starts are drawn finished, the table shows every
// provider, and the costs are for the hours the page opens with.
{
  const calm=matchMedia('(prefers-reduced-motion: reduce)');
  // A start plays back in the time it took: `ms` is the median run, and the clock on the page is the browser's own.
  const play=(ms,frame,end)=>{
    let from=null,id=0;
    const tick=now=>{from??=now;const at=Math.min(now-from,ms);frame(at);if(at<ms)id=requestAnimationFrame(tick);else end?.()};
    id=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(id);
  };
  const clock=ms=>(Math.round(ms/10)/100).toFixed(2);
  // Plays by itself once, when half of it is in the window, and again at each press. Where motion is unwelcome only a press plays it.
  const onceSeen=(box,run)=>{
    if(calm.matches||!('IntersectionObserver' in window))return;
    const eye=new IntersectionObserver(([e])=>{if(e.isIntersecting){eye.disconnect();run()}},{threshold:.5});
    eye.observe(box);
  };

  {
    const box=$('.sb-start'),pill=$('.sb-pill',box),says=$$('.sb-clock',box),ms=+box.dataset.ms;
    let stop;
    const run=()=>{stop?.();stop=play(ms,at=>{pill.style.setProperty('--p',at/ms);says.forEach(s=>{s.textContent=clock(at)})})};
    $('.sb-again',box).addEventListener('click',run);
    onceSeen(box,()=>setTimeout(run,700));
  }
  {
    const box=$('.sb-race'),lanes=$$('.sb-lanes li',box).map(li=>({li,ms:+li.dataset.ms,says:$('.sb-took b span',li)})),most=Math.max(...lanes.map(l=>l.ms));
    let stop;
    const run=()=>{
      stop?.();
      lanes.forEach(l=>l.li.classList.add('running'));
      stop=play(most,at=>lanes.forEach(l=>{
        const now=Math.min(at,l.ms);
        l.li.style.setProperty('--p',now/l.ms);
        l.says.textContent=clock(now);
        if(now===l.ms)l.li.classList.remove('running');
      }));
    };
    $('.sb-again',box).addEventListener('click',run);
    onceSeen(box,run);
  }

  // The providers that have everything asked for, in the order asked for.
  {
    const body=$('.sb-caps tbody'),rows=$$('tr',body),buttons=$$('.sb-filter button'),none=$('.sb-none-left'),count=$('.sb-count');
    const show=()=>{
      const need=buttons.filter(b=>b.dataset.need&&b.getAttribute('aria-pressed')==='true').map(b=>b.dataset.need);
      rows.forEach(r=>{const has=r.dataset.has.split(' ');r.hidden=!need.every(n=>has.includes(n))});
      const left=rows.filter(r=>!r.hidden).length;
      buttons.find(b=>!b.dataset.need).setAttribute('aria-pressed',String(!need.length));
      count.textContent=`${left} of ${rows.length} providers`;
      none.hidden=left>0;
      $('.sb-caps').hidden=!left;
    };
    buttons.forEach(b=>b.addEventListener('click',()=>{
      if(!b.dataset.need)buttons.forEach(o=>o.setAttribute('aria-pressed','false'));
      else b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));
      show();
    }));
    const heads=$$('.sb-caps th[data-sort]');
    heads.forEach(h=>{
      const key=h.dataset.sort,b=document.createElement('button');
      b.type='button';
      b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>';
      b.prepend(h.textContent);
      h.replaceChildren(b);
      b.addEventListener('click',()=>{
        // The first press gives what is most looked for: A to Z, the largest, the cheapest. The next turns it round.
        const was=h.getAttribute('aria-sort'),down=was?was==='ascending':key==='size';
        heads.forEach(o=>o.removeAttribute('aria-sort'));
        h.setAttribute('aria-sort',down?'descending':'ascending');
        const by=key==='name'?(a,b)=>a.dataset.name.localeCompare(b.dataset.name):(a,b)=>a.dataset[key]-b.dataset[key];
        rows.sort((a,b)=>(down?-1:1)*by(a,b)||a.dataset.name.localeCompare(b.dataset.name));
        body.append(...rows);
      });
    });
    heads[0].setAttribute('aria-sort','ascending');
    // Under 800px the header is kept for a screen reader alone (sandboxes.css), so its buttons leave the Tab order: focus never goes where nothing is drawn.
    const unseen=matchMedia('(max-width:799px)'),sorts=heads.map(h=>$('button',h));
    const fit=()=>sorts.forEach(b=>{b.tabIndex=unseen.matches?-1:0;if(unseen.matches&&b===document.activeElement)b.blur()});
    unseen.addEventListener('change',fit);
    fit();
  }

  // A month's bill: hours at the listed rate, and with the switch on, the plan's fee and the credit it gives back. The controls say what they changed
  // beside themselves, since on a phone the rows are below the window.
  {
    const form=$('.sb-ask'),hours=$('#sb-hours'),plan=$('#sb-plan'),list=$('.sb-costs'),rows=$$('li[data-busy]',list),scales=list.dataset.scales.split(' ').map(Number),each=$('#sb-each'),bill=$('.sb-bill'),range=$('#sb-range'),moved=$('#sb-moved dd'),said=$('#sb-said');
    let shown=null;
    const money=n=>'$'+n.toFixed(2),axis=n=>'$'+(n%1?n.toFixed(2):n);
    const work=e=>{
      const h=+hours.value,load=$('[name=load]:checked',form).value;
      const costs=rows.map(li=>{const c=h*li.dataset[load];return {li,cost:plan.checked?+li.dataset.fee+Math.max(0,c-li.dataset.credit):c}});
      const top=Math.max(...costs.map(c=>c.cost)),most=scales.find(s=>s>=top)||top;
      costs.forEach(({li,cost})=>{li.style.setProperty('--w',cost/most);$('.sb-cost b',li).textContent=money(cost)});
      $('#sb-h').textContent=$('#sb-h2').textContent=h;
      $('#sb-mid').textContent=axis(most/2);
      $('#sb-most').textContent=axis(most);
      // Halves of a cent go up, in whole cents: the sum of spread() in ops/sandboxes-page.mjs.
      each.textContent='€'+(Math.round(Math.round(each.dataset.eur*100)/h)/100).toFixed(2);
      bill.classList.toggle('planned',plan.checked);
      const name=li=>$('.sb-who b',li).textContent,span=`${money(Math.min(...costs.map(c=>c.cost)))} to ${money(top)}`;
      range.textContent=span;
      // A move of the slider changes every total. The other two change a few, which are named.
      const pressed=shown&&e&&e.target!==hours,other=pressed?costs.filter(({li,cost})=>money(cost)!==shown.get(li)).sort((a,b)=>a.cost-b.cost||name(a.li).localeCompare(name(b.li))).map(({li,cost})=>`${name(li)} ${money(cost)}`).join(', ')||'Nothing at these hours':'';
      moved.textContent=other;
      said.textContent=pressed?`Changed: ${other}. Cloud range ${span}.`:'';
      shown=new Map(costs.map(({li,cost})=>[li,money(cost)]));
      hours.style.setProperty('--at',(h-hours.min)/(hours.max-hours.min));
      hours.setAttribute('aria-valuetext',`${h} hours, ${span} in the cloud`);
      // Cheapest first. A row that changes place slides to it.
      const order=costs.sort((a,b)=>a.cost-b.cost||$('b',a.li).textContent.localeCompare($('b',b.li).textContent)).map(c=>c.li);
      if(order.every((li,i)=>li===list.children[i+1]))return;
      const was=new Map(order.map(li=>[li,li.getBoundingClientRect().top]));
      list.append(...order);
      if(!calm.matches)order.forEach(li=>{const by=was.get(li)-li.getBoundingClientRect().top;if(by)li.animate([{transform:`translateY(${by}px)`},{transform:'none'}],{duration:420,easing:'cubic-bezier(.16,1,.3,1)'})});
    };
    form.addEventListener('input',work);
    form.addEventListener('submit',e=>e.preventDefault());
    work();
  }

  // A closed row that is linked to (#routing, #gpus, #macos) is open on arrival, from here or from outside. That is no press of the row, so it is not counted.
  // It closes again as the visitor goes back or on to another part, so that Back finds the page as tall as it was and returns to the very line.
  {
    let led=null;
    const lead=hash=>{
      const row=hash.length>1&&document.getElementById(hash.slice(1)),to=row&&row.matches('.sb-det>summary')?row.parentElement:null;
      if(led&&led!==to){led.open=false;led=null}
      if(to&&!to.open){to.open=true;led=to}
    };
    // Before the browser moves there, so that it measures the page as it will stand.
    $$('.sb a[href^="#"]').forEach(a=>a.addEventListener('click',()=>lead(a.hash)));
    for(const moved of ['popstate','hashchange'])addEventListener(moved,()=>lead(location.hash));
    lead(location.hash);
  }

  // The films. Each opens on a picture with one large button, plays once, and goes back to the picture. On a phone it is the upright cut.
  {
    const narrow=matchMedia('(max-width:479px)');
    $$('.sb-frame').forEach(box=>{
      const film=$('video',box),go=$('.sb-play',box),{tall,tallPoster}=film.dataset,wide=film.getAttribute('src'),picture=film.poster;
      const fit=()=>{
        const up=narrow.matches;
        if(up===box.classList.contains('tall')||box.classList.contains('playing'))return;
        box.classList.toggle('tall',up);
        film.poster=up?tallPoster:picture;
        film.src=up?tall:wide;
      };
      film.controls=false;
      fit();
      narrow.addEventListener('change',fit);
      go.addEventListener('click',()=>{box.classList.add('playing');film.controls=true;film.focus();film.play().catch(()=>{})});
      film.addEventListener('ended',()=>{
        const held=document.activeElement===film;
        box.classList.remove('playing');
        film.controls=false;
        film.load();
        fit();
        if(held)go.focus();
      });
    });
  }

  // Copy. Where the clipboard is refused, the text is selected, ready for the keyboard.
  $$('.sb-code').forEach(box=>{
    const button=$('button',box),[label,say]=$$('span',button),was=label.textContent;
    let back;
    button.addEventListener('click',async()=>{
      let done=false;
      try{await navigator.clipboard.writeText($('code',box).textContent);done=true}catch{getSelection().selectAllChildren($('code',box))}
      label.textContent=done?'Copied':'Selected';
      say.textContent=done?'Commands copied':'Commands selected. Copy them with your keyboard.';
      clearTimeout(back);
      back=setTimeout(()=>{label.textContent=was;say.textContent=''},2000);
    });
  });
}

}catch(e){setTimeout(()=>{throw e})}
})();
