(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// integrations.js
// The directory at /integrations/. Without this script it is a list under eight headings, and the categories are links to them.
// With it, the search looks through names, what each does and the three things you could ask with it, so a job ("invoice") finds a
// tool as well as its name does. The prompts are fetched when they are first needed; until then, names and summaries answer.
{
  const hub=$('.ig-hub');
  if(hub){
    const form=$('.ig-find',hub),input=$('#ig-q'),lists=$('.ig-lists',hub),found=$('.ig-found',hub),out=$('.ig-list',found),count=$('#ig-n'),none=$('.ig-none',found);
    const cats=$$('.ig-cats a',hub),groups=$$('.ig-cat',hub),wall=$('.ig-wall',hub),say=$('.ig-say',hub),all=$('#all');
    const STOP=new Set('a an and any are at by can do for from get how i in into is it me my of on or our pill the this that to up us use we what when which who with your'.split(' '));
    // Words without accents, case or a plain ending, so "invoices" and "invoicing" meet at "invoic".
    const words=s=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().match(/[a-z0-9]+/g)||[];
    const stem=w=>w.length>4?w.replace(/(?:ing|ies|es|ed|s|e|y)$/,''):w;
    const bag=s=>words(s).map(stem);
    const marks=new Map($$('a',wall).map(a=>[a.dataset.s,a]));
    const items=groups.flatMap(g=>$$('.ig',g).map(a=>{
      const name=$('b',a).textContent,sum=$('.ig-t span',a).textContent;
      return{slug:a.pathname.split('/')[2],row:a.parentNode,cat:g.id,name,sum,low:words(name).join(' '),n:bag(name),d:bag(sum),k:[],p:[]};
    }));
    const by=new Map(items.map(x=>[x.slug,x]));
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let cat='',asked;

    const load=()=>asked??=fetch(form.dataset.index).then(r=>r.ok?r.json():Promise.reject(new Error(`index ${r.status}`))).then(rows=>{
      for(const {s,k,p} of rows){const x=by.get(s);if(x){x.k=bag(k);x.p=p.map(t=>({t,w:bag(t)}))}}
      if(input.value)draw();
    }).catch(()=>{asked=undefined});

    // Every word asked for must be somewhere. A name counts most, then what it does, then what you could ask with it.
    const has=(bag,w)=>bag.some(x=>x===w)?1:bag.some(x=>x.startsWith(w))?.8:0;
    const score=(x,ask,q)=>{
      let sum=0;
      for(const w of ask){
        const p=x.p.reduce((m,p)=>Math.max(m,has(p.w,w)),0),best=Math.max(60*has(x.n,w),30*has(x.k,w),24*has(x.d,w),10*p);
        if(!best)return 0;
        sum+=best;
      }
      return sum+(x.low===q?200:x.low.startsWith(q)?80:0);
    };
    // The prompt that answers the search best, when one does.
    const asks=(x,ask)=>{
      let best=null,top=0;
      for(const p of x.p){const n=ask.reduce((n,w)=>n+has(p.w,w),0);if(n>top){top=n;best=p.t}}
      return best;
    };

    // The wall: a mark under the pointer says one thing you could ask with it.
    const show=a=>{
      const x=by.get(a.dataset.s);
      if(!x||a.classList.contains('lit'))return;
      $('.lit',wall)?.classList.remove('lit');
      a.classList.add('lit');
      $('.ig-ic',say).replaceChildren($('svg',a).cloneNode(true));
      $('b',say).textContent=x.name;
      $('p',say).textContent=x.p[0]?.t||x.sum;
      say.classList.remove('new');void say.offsetWidth;say.classList.add('new');
    };

    const draw=()=>{
      const typed=input.value.trim(),raw=words(typed),kept=raw.filter(w=>!STOP.has(w)),ask=(kept.length?kept:raw).map(stem),q=raw.join(' ');
      const inCat=x=>!cat||x.cat===cat;
      let on=null;
      found.hidden=!typed;
      if(typed){
        const hits=ask.length?items.filter(inCat).map(x=>[score(x,ask,q),x]).filter(h=>h[0]).sort((a,b)=>b[0]-a[0]||a[1].name.localeCompare(b[1].name)):[];
        out.replaceChildren(...hits.map(([,x])=>{
          const li=x.row.cloneNode(true),say=asks(x,ask);
          if(say){const s=document.createElement('span');s.className='ig-ask';s.textContent=say;$('.ig-t',li).append(s)}
          return li;
        }));
        const where=cat?` in ${$('h2',document.getElementById(cat)).textContent}`:'';
        count.textContent=hits.length?`${hits.length} ${hits.length===1?'integration':'integrations'} for “${typed}”${where}`:`Nothing built in for “${typed}”${where}.`;
        none.hidden=hits.length>0;
        on=new Set(hits.map(h=>h[1].slug));
      }else{
        out.replaceChildren();count.textContent='';none.hidden=true;
        if(cat)on=new Set(items.filter(inCat).map(x=>x.slug));
      }
      for(const g of groups)g.hidden=!!typed||!!cat&&g.id!==cat;
      lists.classList.toggle('one',!!cat);
      for(const [s,a] of marks)a.classList.toggle('off',!!on&&!on.has(s));
      // The mark that speaks is one of those that are lit: the best answer, or the first of the category.
      if(on&&on.size&&!on.has($('.lit',wall)?.dataset.s))show(marks.get([...on][0]));
    };

    // What was asked for comes into view: from further down the list, or from the first screen, where it would be under the fold.
    const top=()=>{const y=all.getBoundingClientRect().top;if(y<0||y>innerHeight*.45)all.scrollIntoView({behavior:reduced.matches?'auto':'smooth'})};
    input.addEventListener('focus',load,{once:true});
    input.addEventListener('input',()=>{load();draw();if(input.value.trim())top()});
    form.addEventListener('submit',e=>{e.preventDefault();draw();$('.ig',out)?.focus()});
    $('.mini',none).addEventListener('click',()=>{input.value='';draw();input.focus()});
    for(const a of cats)a.addEventListener('click',e=>{
      if(e.metaKey||e.ctrlKey||e.shiftKey)return;
      e.preventDefault();
      cat=a.dataset.c;
      for(const b of cats)b===a?b.setAttribute('aria-current','true'):b.removeAttribute('aria-current');
      a.scrollIntoView({block:'nearest',inline:'center'});
      draw();top();
      history.replaceState(history.state,'',location.pathname+location.search+(cat?'#'+cat:''));
    });

    wall.addEventListener('pointerenter',load,{once:true});
    wall.addEventListener('pointerover',e=>{const a=e.target.closest('a');if(a&&e.pointerType!=='touch')show(a)});

    const asking=new URLSearchParams(location.search).get('q');
    if(asking)input.value=asking;
    if(input.value.trim()){load();draw();top()}
  }
}

}catch(e){setTimeout(()=>{throw e})}
})();
