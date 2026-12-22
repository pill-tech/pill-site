// Say it once. Four of a project's threads stand side by side, and the thing said in the first is marked wherever another
// thread knows it. The page is written as the first project, in Pill. This redraws it for each of the six projects, for each of
// the three ways to work (data-way on the window: mind, apart, long) and for what is said. Nothing is hidden for it: until the
// window is first seen, and with reduced motion, every line is simply there.
{
  const stage=$('#projects .pj-stage');
  if(stage){
    // For each project: the thread a thing is said in, the sentence ({v} is the part that can be changed), the answer there and
    // the values it can take. Then three other threads: the thread, what you ask it, what it answers as the same mind, and
    // what a separate chat asks back. Then what one long chat says to all four asks, and four more of the project's threads.
    const WORLDS=[
      {name:'Growth Fund II',n:104,at:'Portfolio valuations',say:'Orchard is worth {v} now.',ok:'Noted.',values:['$2.4m','$3.0m','$1.8m'],
        threads:[
          ['Q3 investor letter','Read me the Orchard line.','“We now value Orchard at {v}, and say why on page 3.”','What is Orchard worth now?'],
          ['Annual meeting','Are the slides ready?','Ready. Slide 6 has Orchard at {v}.','Which valuations do I use?'],
          ['Audit pack','What does the auditor get?','The papers behind Orchard at {v}.','Has any valuation changed?']],
        queue:'One thing at a time. The valuation first, then the letter, the slides and the audit pack.',
        more:['Capital call 7','Tax estimates','Investor portal','Board decks']},
      {name:'Booking app',n:65,at:'Release 4.2',say:'Ship 4.2 on {v}.',ok:'It is set.',values:['Thursday','Friday','Monday'],
        threads:[
          ['Launch email','When does the email go?','On {v}, the moment 4.2 is live.','When does 4.2 ship?'],
          ['App Store page','Are the screenshots in?','In, and set to appear on {v}.','Which day is the release?'],
          ['Support replies','What are we telling people?','That offline mode arrives on {v}.','What is changing, and when?']],
        queue:'One thing at a time. The release first, then the email, the store page and the replies.',
        more:['Help center','Translations','Uptime alerts','Waitlist']},
      {name:'Summer campaign',n:91,at:'Key visual',say:'Go with {v}.',ok:'It is the look of the campaign.',values:['Last light','Low sun','The can'],
        threads:[
          ['Billboard','Show me the billboard.','Here it is, set in {v}.','Which route did you choose?'],
          ['Cutdowns','Where does each cut open?','Each opens on {v}, all six.','Which key visual are we using?'],
          ['Creator briefs','What do creators get?','The look of {v}, and the line.','Which look do I send them?']],
        queue:'One thing at a time. The key visual first, then the billboard, the cuts and the briefs.',
        more:['Landing page','Media plan','Music license','Budget tracker']},
      {name:'Sleep study',n:52,at:'Analysis',say:'Rerun it with {v} people.',ok:'Done. The effect holds.',values:['140','134','150'],
        threads:[
          ['Figures','Is figure 2 current?','Yes. Redrawn for {v} people.','Which run do I plot?'],
          ['Reviewer replies','Answer point 2.','Answered: the rerun has {v} people.','What did the rerun include?'],
          ['Methods','What does it say now?','That {v} people are in, and why.','Who is in the analysis now?']],
        queue:'One thing at a time. The rerun first, then the figures, the replies and the methods.',
        more:['Paper draft','Cover letter','Conference talk','Grant report']},
      {name:'Ceramics shop',n:78,at:'Prices',say:'Make the speckled mug {v}.',ok:'Done. It is live in the shop.',values:['$32','$28','$36'],
        threads:[
          ['Newsletter','Read me the mug line.','“Our speckled mug, {v}, is back in stock.”','What does the mug cost now?'],
          ['Wholesale list','What goes to the cafés?','The new list, worked out from {v}.','Has any price changed?'],
          ['Ads','What is running today?','The mug at {v}, since this morning.','Which price goes in the ad?']],
        queue:'One thing at a time. The price first, then the newsletter, the list and the ads.',
        more:['Kiln schedule','Stock count','Instagram posts','Bookkeeping']},
      {name:'Our wedding',n:39,at:'Guest list',say:'The final count is {v}.',ok:'Noted.',values:['94','96','90'],
        threads:[
          ['Catering','What is the order?','Dinner for {v}, seven vegetarian.','How many are coming?'],
          ['Seating plan','Is the plan done?','Done. All {v} have a seat.','What is the final count?'],
          ['Place cards','How many cards?','{v}, one for every guest.','How many names do I print?']],
        queue:'One thing at a time. The guest list first, then the catering, the seating and the cards.',
        more:['Flowers','Honeymoon','Photographer','Budget']},
    ];
    // What each way of working comes to, under the threads.
    const SAY={mind:w=>'Said once. Known in all '+w.n+' threads, and in no other project.',apart:()=>'You tell each one again.',long:()=>'Every job waits its turn.'};
    const picks=$$('#projects .choices button'),ways=$$('.pj-ways button',stage),cols=$$('.pj-t',stage);
    const nameEl=$('#pj-name'),threadsEl=$('.pj-threads',stage),oneEl=$('.pj-one',stage),sayEl=$('#pj-say'),moreEl=$('#pj-more'),liveEl=$('#pj-live');
    let world=0,way='mind',seenOnce=null;
    const chosen=WORLDS.map(()=>0);
    const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
    const fill=(text,v)=>text.replace('{v}',()=>v);
    // One line of a thread, with who is speaking said before it for a screen reader. Where the thing said is known, it is marked.
    const line=(who,text,v,known)=>{
      const li=el('li',who==='You'?'pj-me':'pj-it'),[a,b]=text.split('{v}');
      li.append(el('span','vh',who+': '),a);
      if(b!==undefined)li.append(known?el('b','pj-k',v):v,b);
      return li;
    };
    // The other things you could have said, in the thread you said it in.
    const others=w=>{
      const p=el('p','pj-or');
      p.append(el('span','','Or say'));
      w.values.forEach((v,i)=>{
        if(i===chosen[world])return;
        const b=el('button','',v);
        b.type='button';b.dataset.demoTrack='say:change';b.setAttribute('aria-label','Say '+v);
        b.onclick=()=>{chosen[world]=i;wake();draw();arrive(true);tell();$('.pj-or button',isLong()?oneEl:cols[0])?.focus({preventScroll:true})};
        p.append(b);
      });
      return p;
    };
    const isLong=()=>way==='long';
    function draw(){
      const w=WORLDS[world],v=w.values[chosen[world]];
      nameEl.textContent=w.name;
      stage.dataset.way=way;
      threadsEl.hidden=isLong();oneEl.hidden=!isLong();
      if(isLong()){
        // One long chat: the thing said and the three asks, one after another, and one answer for them all.
        const ol=el('ol','pj-msgs');
        ol.append(line('You',w.say,v,true),...w.threads.map(t=>line('You',t[1])),line('Reply',w.queue));
        oneEl.replaceChildren(ol,others(w));
      }else cols.forEach((col,i)=>{
        const t=w.threads[i-1],ol=el('ol','pj-msgs');
        $('h3',col).textContent=i?t[0]:w.at;
        if(!i)ol.append(line('You',w.say,v,true),line(way==='mind'?'Pill':'Reply',w.ok));
        // As one mind a thread answers with what it already knows. As a separate chat it asks, and you say it again.
        else if(way==='mind')ol.append(line('You',t[1]),line('Pill',t[2],v,true));
        else ol.append(line('You',t[1]),line('Reply',t[3]),line('You',w.say,v,true));
        $('.pj-msgs',col).replaceWith(ol);
        if(!i){$('.pj-or',col)?.remove();col.append(others(w))}
      });
      sayEl.textContent=SAY[way](w);
      moreEl.textContent=w.more.join(', ')+' and '+(w.n-4-w.more.length)+' more';
      tie();
    }
    // The red thread: from the thing said in the first thread to each place it is known, under the words on the way and through the
    // gap between two threads. Only as one mind, and only where the four stand in a row.
    const NS='http://www.w3.org/2000/svg',lineEl=document.createElementNS(NS,'svg');
    lineEl.setAttribute('class','pj-line');lineEl.setAttribute('aria-hidden','true');threadsEl.before(lineEl);
    function tie(d){
      lineEl.classList.remove('pj-run');lineEl.replaceChildren();
      if(way!=='mind'||!matchMedia('(min-width:1181px)').matches)return;
      const s=stage.getBoundingClientRect(),at=cols.map(c=>{
        const k=$('.pj-k',c),r=k&&k.getBoundingClientRect(),b=c.getBoundingClientRect();
        return r&&{l:r.left-s.left,r:r.right-s.left,y:r.bottom-s.top+r.height*.12,a:b.left-s.left,z:b.right-s.left};
      });
      if(at.some(p=>!p))return;
      lineEl.setAttribute('width',Math.round(s.width));lineEl.setAttribute('height',Math.round(s.height));
      at.slice(1).forEach((q,i)=>{
        const p=at[i],path=document.createElementNS(NS,'path'),x0=p.r+1,x1=p.z-14,x2=q.a+14,x3=q.l-1,m=(x1+x2)/2;
        // Under the rest of the line, into the gap, and up to where the next one starts.
        path.setAttribute('d',`M${x0} ${p.y}L${Math.max(x0,x1)} ${p.y}C${m+10} ${p.y} ${m-10} ${q.y} ${Math.min(x2,x3)} ${q.y}L${x3} ${q.y}`);
        path.setAttribute('pathLength','1');
        if(d!=null)path.style.setProperty('--d',Math.round(d+i*90)+'ms');
        lineEl.append(path);
      });
      if(d!=null&&!reduced.matches)lineEl.classList.add('pj-run');
    }
    // What has just been said arrives in order (--d, projects.css): you say it in one thread, then you ask in the others. As one
    // mind they answer in the same instant; as separate chats they ask back, and you say it again in each, one after another.
    // After a change of mind, only what follows from it arrives. The first time through is unhurried (pace 1); a press is brisker.
    function arrive(changed,pace=.62){
      if(reduced.matches)return;
      tie(changed?760:2300*pace);
      const go=(n,d)=>{if(!n)return;n.style.setProperty('--d',Math.round(d)+'ms');n.classList.add('pj-go')};
      if(isLong()){
        const li=$$('.pj-msgs>li',oneEl),last=li.length-1;
        li.forEach((n,i)=>{if(i===last)go(n,changed?420:(last*190+620)*pace);else if(!changed||!i)go(n,i*190*pace)});
        return;
      }
      cols.forEach((col,i)=>{
        const li=$$('.pj-msgs>li',col);
        if(!i){go(li[0],0);go(li[1],changed?300:520*pace);return}
        if(!changed)go(li[0],(1000+i*130)*pace);
        if(way==='mind')go(li[1],changed?720:2150*pace);
        else{if(!changed)go(li[1],2150*pace);go(li[2],changed?650+(i-1)*550:(3050+(i-1)*600)*pace)}
      });
    }
    // For a screen reader: what the window now shows, said once.
    function tell(){
      const w=WORLDS[world],v=w.values[chosen[world]],said='You, in '+w.at+': '+fill(w.say,v);
      liveEl.textContent=isLong()?said+' '+w.threads.map(t=>t[1]).join(' ')+' Reply: '+w.queue+' '+SAY.long()
        :said+' '+w.threads.map(t=>t[0]+': '+(way==='mind'?fill(t[2],v):t[3])).join(' ')+' '+SAY[way](w);
    }
    // A hand on the window ends the wait for it to be seen.
    const wake=()=>{if(seenOnce){seenOnce();seenOnce=null}};
    picks.forEach((b,i)=>b.onclick=()=>{
      world=i;
      picks.forEach((o,j)=>o.setAttribute('aria-pressed',String(i===j)));
      wake();draw();arrive(false);tell();
      // The dial further down is set for the same project (dial.js).
      scope.selectedIndex=i;dial();
    });
    ways.forEach(b=>b.onclick=()=>{
      way=b.dataset.way;
      ways.forEach(o=>o.setAttribute('aria-pressed',String(o===b)));
      wake();draw();arrive(false);tell();
      animate(sayEl,'selected');
    });
    draw();
    // Measured again when the window changes, and once the page's own face has arrived.
    addEventListener('resize',()=>tie(),{passive:true});
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>tie());
    // As the window is first seen, what it holds is said in order, once. Its lines are only held back while it waits just out of
    // sight, so a page that is captured whole, or read without motion, shows all of it.
    if(!reduced.matches&&'IntersectionObserver' in window&&stage.getBoundingClientRect().top>innerHeight){
      let armed=false;
      // A window that shows the whole page at once is a picture being taken of it: nothing is held back or played for that.
      const whole=()=>innerHeight>=document.documentElement.scrollHeight-4;
      // Held back only while the window is still wholly out of sight, so a page that is jumped to shows it as written.
      const near=new IntersectionObserver(([e])=>{
        if(!seenOnce)return;
        const top=e.boundingClientRect.top;
        if(e.isIntersecting&&top>=innerHeight&&!armed&&!whole()){armed=true;stage.classList.add('pj-held')}
        else if(armed&&(whole()||!e.isIntersecting&&top>0)){armed=false;stage.classList.remove('pj-held')}
      },{rootMargin:'0px 0px 70% 0px'});
      // Seen as soon as its first 80px are on screen, at any size: a window taller than the screen is never left waiting blank.
      const seen=new IntersectionObserver(([e])=>{if(e.isIntersecting&&seenOnce){const was=armed&&!whole();wake();if(was)arrive(false,1)}},
        {rootMargin:'0px 0px -80px 0px',threshold:0});
      seenOnce=()=>{near.disconnect();seen.disconnect();armed=false;stage.classList.remove('pj-held')};
      near.observe(stage);seen.observe(stage);
    }
    // A page being printed shows every line as written.
    addEventListener('beforeprint',wake);
  }
}
