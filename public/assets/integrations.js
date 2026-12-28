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
    const form=$('.ig-find',hub),input=$('#ig-q'),clear=$('.ig-x',form),lists=$('.ig-lists',hub),found=$('.ig-found',hub),out=$('.ig-list',found),count=$('#ig-n'),none=$('.ig-none',found),wide=$('.ig-wide',none),part=$('.ig-part',found),again=$('.ig-again',part);
    const row=$('.ig-cats',hub),cats=$$('a',row),groups=$$('.ig-cat',hub),wall=$('.ig-wall',hub),say=$('.ig-say',hub),all=$('#all'),answer=$('#mcp');
    const STOP=new Set('a an and any are at by can do for from get how i in into is it me my of on or our pill the this that to up us use we what when which who with your'.split(' '));
    // Words without accents, case or a plain ending, so "invoices" and "invoicing" meet at "invoic".
    const words=s=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().match(/[a-z0-9]+/g)||[];
    const stem=w=>w.length>4?w.replace(/(?:ing|ies|es|ed|s|e|y)$/,''):w;
    const bag=s=>words(s).map(stem);
    const marks=new Map($$('a',wall).map(a=>[a.dataset.s,a]));
    const items=groups.flatMap(g=>$$('.ig',g).map(a=>{
      const name=$('b',a).textContent,sum=$('.ig-t span',a).textContent;
      return{slug:a.pathname.split('/')[2],row:a.parentNode,cat:g.id,name,sum,low:words(name).join(' '),n:bag(name),d:bag(sum),f:[],a:[],k:[],p:[]};
    }));
    const by=new Map(items.map(x=>[x.slug,x]));
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let cat='',asked,state='';

    // state: '' before it is asked for, then 'wait', 'whole' or 'part' (it did not come: only names and summaries are searched).
    const load=()=>{
      if(asked)return;
      state='wait';
      asked=fetch(form.dataset.index).then(r=>r.ok?r.json():Promise.reject(new Error(`index ${r.status}`))).then(rows=>{
        for(const {s,f='',a,k,p} of rows){const x=by.get(s);if(x){x.f=bag(f);x.a=bag(a);x.k=bag(k);x.p=p.map(t=>({t,w:bag(t)}))}}
        state='whole';
      }).catch(()=>{asked=undefined;state='part'}).then(()=>{if(input.value)draw()});
    };

    // Every word asked for must be somewhere. A name counts most, then another name people know it by, then what it does, then what
    // you could ask with it. Where two go by one name, as Email and Microsoft 365 do by Outlook, f says which it means first.
    const has=(bag,w)=>bag.some(x=>x===w)?1:bag.some(x=>x.startsWith(w))?.8:0;
    const score=(x,ask,q)=>{
      let sum=0;
      for(const w of ask){
        const p=x.p.reduce((m,p)=>Math.max(m,has(p.w,w)),0),best=Math.max(60*has(x.n,w),44*has(x.a,w),24*has(x.d,w),18*has(x.k,w),10*p);
        if(!best)return 0;
        sum+=best+has(x.f,w);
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
      found.hidden=!typed;clear.hidden=!input.value;
      if(typed){
        const every=ask.length?items.map(x=>[score(x,ask,q),x]).filter(h=>h[0]).sort((a,b)=>b[0]-a[0]||a[1].name.localeCompare(b[1].name)):[];
        const hits=every.filter(h=>inCat(h[1]));
        // A result is made once and kept, so its mark is not drawn anew at every letter.
        out.replaceChildren(...hits.map(([,x])=>{
          if(!x.hit){x.hit=x.row.cloneNode(true);x.ask=document.createElement('span');x.ask.className='ig-ask';$('.ig-t',x.hit).append(x.ask)}
          x.ask.textContent=asks(x,ask)||'';x.ask.hidden=!x.ask.textContent;
          return x.hit;
        }));
        const where=cat?` in ${$('h2',document.getElementById(cat)).textContent}`:'';
        const n=(k)=>`${k} ${k===1?'integration':'integrations'}`,rest=every.length;
        count.textContent=hits.length?`${n(hits.length)} for “${typed}”${where}`:state==='wait'?'Searching…':rest?`Nothing${where} for “${typed}”.`:state==='part'?`No name or summary has “${typed}”${where}.`:`Nothing built in for “${typed}”.`;
        // Only names and summaries were searched: said whatever they found, since the best answer may be one they do not hold.
        part.hidden=state!=='part';
        // Nothing here is one of three things: another category has it, the whole search did not load, or it is not built in.
        none.hidden=hits.length>0||state==='wait';
        wide.hidden=!(cat&&(rest||state==='part'));
        const why=$('p',none);
        why.hidden=!rest&&state==='part';
        why.textContent=rest?`${n(rest)} in other categories.`:'Ask Pill to build and test the plugin, then approve it on its integration page.';
        on=new Set(hits.map(h=>h[1].slug));
      }else{
        out.replaceChildren();count.textContent='';none.hidden=part.hidden=true;
        if(cat)on=new Set(items.filter(inCat).map(x=>x.slug));
      }
      // The answer about them all is for the whole list: what was asked for stands first.
      answer.hidden=!!typed||!!cat;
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
    for(const b of [clear,$('.ig-clear',none)])b.addEventListener('click',()=>{input.value='';draw();input.focus()});
    again.addEventListener('click',()=>{load();draw();input.focus()});
    wide.addEventListener('click',()=>{pick('');input.focus()});
    // On a phone the categories are one row that is pushed sideways: the one chosen, or reached by Tab, is brought whole into it, and
    // the row fades on the side where it goes on. One that is pressed takes the focus before the press is over, and must stay under it.
    const edges=()=>{row.classList.toggle('past',row.scrollLeft>4);row.classList.toggle('end',row.scrollLeft+row.clientWidth>=row.scrollWidth-4)};
    const reveal=a=>{
      if(row.scrollWidth<=row.clientWidth)return;
      const r=row.getBoundingClientRect(),b=a.getBoundingClientRect();
      row.scrollTo({left:row.scrollLeft+b.left-r.left-(r.width-b.width)/2,behavior:reduced.matches?'auto':'smooth'});
    };
    row.addEventListener('scroll',edges,{passive:true});
    addEventListener('resize',edges);
    row.addEventListener('focusin',e=>{const a=e.target.closest('a');if(a?.matches(':focus-visible'))reveal(a)});
    edges();

    // The category chosen, what is listed and the address always say the same: from a press, a link to /integrations/#software-cloud,
    // a reload, or Back.
    const choose=c=>{
      cat=groups.some(g=>g.id===c)?c:'';
      for(const b of cats)if(b.dataset.c===cat){b.setAttribute('aria-current','true');reveal(b)}else b.removeAttribute('aria-current');
      draw();
    };
    const pick=c=>{
      choose(c);top();
      history.replaceState(history.state,'',location.pathname+location.search+(cat?'#'+cat:''));
    };
    for(const a of cats)a.addEventListener('click',e=>{
      if(e.metaKey||e.ctrlKey||e.shiftKey)return;
      e.preventDefault();
      pick(a.dataset.c);
    });
    // A link to the answer is followed while the answer is still put away, so the page goes to it once it is back.
    const arrive=()=>{
      const c=location.hash.slice(1),away=answer.hidden;
      if(c===cat)return;
      choose(c);
      if(cat)all.scrollIntoView();else if(away&&c===answer.id)answer.scrollIntoView();
    };
    addEventListener('hashchange',arrive);

    wall.addEventListener('pointerenter',load,{once:true});
    wall.addEventListener('pointerover',e=>{const a=e.target.closest('a');if(a&&e.pointerType!=='touch')show(a)});

    const asking=new URLSearchParams(location.search).get('q');
    if(asking)input.value=asking;
    arrive();
    if(input.value.trim()){load();draw();top()}
  }
}

}catch(e){setTimeout(()=>{throw e})}
})();
