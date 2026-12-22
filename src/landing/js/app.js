// The window under the strands: the Booking app, in Pill. Every one of its 104 threads opens (threads.data.js), six of them in full.
// They are one mind, and the window is honest about it: there is one release day, kept once (day), and every thread, the Wiki and the
// Deliverables read it from there. Move it in Inbox, and the strands that knew the old day ring as they change.
if(Harp){
  const win=$('.ap-win'),main=$('#ap-main'),title=$('#ap-title'),by=$('#ap-by'),body=$('#ap-body'),form=$('#ap-ask'),q=$('#ap-q');
  const doc=$('#ap-doc'),paper=$('#ap-paper'),docT=$('#ap-doc-t'),docR=$('#ap-doc-r'),count=$('#ap-n'),live=$('#ap-live'),list=$('#ap-list');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)'),narrow=matchMedia('(max-width:760px)');
  const RAW=THREADS.map(t=>t.said),KNOWS=RAW.map((s,i)=>/Thursday/.test(s)?i:-1).filter(i=>i>=0);
  let day='Thursday',shipped=false,sent=false,at=THREADS.findIndex(t=>t.name==='Release 4.2'),pane='thread',file='email',asked=0,timer=0;
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const say=s=>s.replace(/Thursday/g,day);
  const line=(who,text)=>{const p=el('p',who==='You'?'ap-me':'ap-it');p.append(el('span','vh',who+': '),say(text));return p};
  const icon=d=>{const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d',d);s.append(p);return s};
  const FILES={
    email:['Launch email','Document, revision 4','Revision 4'],
    sheet:['Spring pricing','Spreadsheet, revision 9','Revision 9'],
    deck:['Investor update','4 slides, revision 2','Revision 2'],
  };
  const chip=k=>{
    const b=el('button','ap-file');b.type='button';b.dataset.demoTrack='app:file';
    const s=el('span');s.append(el('b','',FILES[k][0]),el('small','',FILES[k][1]));
    b.append(icon('M6 3h8l4 4v14H6zM14 3v4h4M9 12h6m-6 4h6'),s);b.onclick=()=>show(k,true);
    return b;
  };
  // Six threads in full: what you said, what it did first, what it answered, and the Deliverable it made.
  const FULL={
    'Release 4.2':[['You','Get 4.2 ready to ship, and everything that goes out with it.'],['act','Asked Launch email, App Store page and Help center where they are'],['Pill','The app is built, tested, and read by a second AI. The launch email, both stores and the home page are ready. They wait for each other, so it all goes out together.'],['file','email'],['end']],
    'Launch email':[['You','Write the email for 4.2. Short, and no jargon.'],['act','Read Offline mode, Brand guide and Spring pricing'],['Pill','Here it is. It says “without a connection”, as your brand guide asks, and it has the new price.'],['file','email'],['Pill','It goes at 9:05 on Thursday, once 4.2 is live. Not before.']],
    'Spring pricing':[['You','Should we go from $9 to $12?'],['act','Read Pricing survey, Prices elsewhere and Why people leave'],['Pill','Yes. At $12 a month you lose 3 people in every 100 and earn 29% more. At $15 you lose too many. The working is in the sheet.'],['file','sheet'],['Pill','The pricing page, both stores and the May forecast already use it.']],
    'App Store page':[['You','Are the new pictures in?'],['act','Took six screens from Beta build'],['Pill','In, for both stores. They appear on Thursday with 4.2, so nobody sees a screen that is not there yet.']],
    'Support replies':[['You','What are people asking about today?'],['act','Read 31 messages'],['Pill','23 asked for offline mode. I told each of them it arrives on Thursday.'],['Pill','One wanted a refund. It was within the rules, so it is done.']],
    'Investor update':[['You','Draft this month’s update for investors.'],['act','Read Spring pricing, May forecast and Release 4.2'],['Pill','Four slides. The forecast uses the $12 price, and the release is on slide 2, on Thursday.'],['file','deck']],
  };
  // What any thread can be asked. The first answer is the one thing they all know, as it stands now.
  const ASK=[
    ['When does 4.2 ship?',()=>shipped?`On ${day} at 9:00. You said yes to it in Inbox.`:`On ${day} at 9:00, if you say yes. The ask is in your Inbox.`],
    ['And what will it cost?',()=>'$12 a month. Spring pricing has the working.'],
    ['Who else is on this?',()=>'103 other threads. Release 4.2 holds back everything that has to go out together.'],
  ];
  const mark=pressed=>{
    for(const b of $$('button',list))b.setAttribute('aria-pressed',String(pane==='thread'&&b.dataset.thread===THREADS[at].name));
    for(const b of $$('.ap-nav button',win))b.setAttribute('aria-pressed',String(b.dataset.to===(pane==='thread'?'':pane)));
    win.dataset.pane=pane;
    if(pressed)live.textContent=title.textContent+'. '+[...body.children].map(n=>n.textContent).join(' ');
  };
  const enter=()=>{body.scrollTop=0;if(!reduced.matches){body.classList.remove('ap-in');void body.offsetWidth;body.classList.add('ap-in')}};
  const who=ai=>{const [f,n]=Harp.MARK[ai],i=el('img','mono');i.src='/assets/'+f+'.svg';i.alt='';i.width=i.height=16;by.replaceChildren(i,n);by.hidden=false};
  function thread(i,pressed){
    clearTimeout(timer);
    const t=THREADS[i],full=FULL[t.name];
    at=i;pane='thread';asked=0;
    title.textContent=t.name;who(t.ai);form.hidden=false;
    const out=[];
    if(full)for(const [k,v] of full){
      if(k==='act')out.push(el('p','ap-act',v));
      else if(k==='file')out.push(chip(v));
      else if(k==='end')out.push(line('Pill',shipped?'You said yes. It all goes out on Thursday at 9:00.':'Shipping is your call, so I have asked in your Inbox.'));
      else out.push(line(k,v));
    }else out.push(line('You','Where are we with this?'),line('Pill',RAW[i]));
    body.replaceChildren(...out);
    ask();enter();Harp.set(i);
    const f=full&&full.find(x=>x[0]==='file');
    if(f&&!narrow.matches)show(f[1]);
    mark(pressed);
  }
  const ask=()=>{const [text]=ASK[asked%ASK.length];q.textContent=text;$('button',form).setAttribute('aria-label','Send: '+text)};
  form.addEventListener('submit',e=>{
    e.preventDefault();
    clearTimeout(timer);$('.ap-dots',body)?.remove();
    const [text,answer]=ASK[asked%ASK.length],mine=line('You',text),dots=el('p','ap-dots');
    dots.append(el('i'),el('i'),el('i'));
    mine.classList.add('ap-new');body.append(mine);
    asked++;ask();
    const reply=()=>{dots.remove();const r=line('Pill',answer());r.classList.add('ap-new');body.append(r);live.textContent=r.textContent;down()};
    if(reduced.matches)reply();else{body.append(dots);timer=setTimeout(reply,620)}
    down();
  });
  const down=()=>body.scrollTo({top:body.scrollHeight,behavior:reduced.matches?'auto':'smooth'});
  // ---------- Inbox
  const button=(text,cls,track,f)=>{const b=el('button',cls,text);b.type='button';if(track)b.dataset.demoTrack=track;b.onclick=f;return b};
  const card=(head,text,from,...acts)=>{
    const c=el('div','ap-card'),row=el('div','ap-row');
    c.append(el('h4','',say(head)),el('p','',say(text)));
    if(acts.length){row.append(...acts);c.append(row)}
    if(from)c.append(el('small','','From '+from));
    return c;
  };
  function inbox(pressed){
    clearTimeout(timer);
    pane='inbox';title.textContent='Inbox';by.hidden=true;form.hidden=true;
    const out=[el('h5','','Asks')];
    out.push(shipped
      ?card('4.2 ships on Thursday at 9:00',`${KNOWS.length} threads were waiting to hear. All of them know.`,'',button('See what changed','ap-b','',()=>thread(THREADS.findIndex(t=>t.name==='Launch email'),true)))
      :card('Ship 4.2 on Thursday at 9:00?','It is built, tested and reviewed. The email, both stores and the home page go out with it.','Release 4.2',
        button('Yes','ap-b ap-yes','app:yes',()=>decide(day)),button('Make it Monday','ap-b','app:move',()=>decide('Monday'))));
    out.push(sent
      ?card('The launch email is approved','It goes to 8,200 people at 9:05 on Thursday.','')
      :card('Send the launch email to 8,200 people?','It goes five minutes after 4.2 is live. Change any word of it first.','Launch email',
        button('Approve','ap-b ap-go','',()=>{sent=true;tally();inbox(true)}),button('Open it','ap-b','app:file',()=>show('email',true))));
    out.push(el('h5','','Notices'),
      card('Investor update is ready','Four slides, with the $12 price.','Investor update',button('Open it','ap-b','app:file',()=>show('deck',true))),
      card('The help center is up to date','Nine pages now cover offline mode.','Help center'));
    body.replaceChildren(...out);
    enter();mark(pressed);
  }
  const tally=()=>{const n=(shipped?0:1)+(sent?0:1);count.textContent=n;count.hidden=!n};
  // One decision. What was kept once is changed once, and everything that reads it follows.
  function decide(d){
    const moved=d!==day;
    day=d;shipped=true;
    THREADS.forEach((t,i)=>{t.said=say(RAW[i])});
    tally();inbox();show(file);
    // The strand that is named is one that has just changed.
    Harp.set(THREADS.findIndex(t=>t.name==='Launch email'));
    Harp.ring(KNOWS,moved);
    live.textContent=`4.2 ships on ${day} at 9:00. ${KNOWS.length} threads know.`;
  }
  // ---------- Wiki
  function wiki(pressed){
    clearTimeout(timer);
    pane='wiki';title.textContent='Wiki';by.hidden=true;form.hidden=true;
    const d=el('div','ap-wiki'),dl=el('dl');
    for(const [k,v] of [['Ships','Thursday at 9:00'+(shipped?'':', if you say yes')],['What is new','Offline mode'],['Price','$12 a month, from $9'],['We say','“without a connection”'],['We never say','“offline-first”'],['Goes out together','The app, both stores, the email, the home page']]){
      const r=el('div');r.append(el('dt','',k),el('dd','',say(v)));dl.append(r);
    }
    d.append(el('h4','','Release 4.2'),dl,el('p','','Written by the threads that settled each line, and read by all 104. You can change it too.'));
    body.replaceChildren(d);
    enter();mark(pressed);
  }
  // ---------- Deliverables
  const cells=(row,tag)=>{const tr=el('tr');row.forEach(c=>tr.append(el(tag,'',c)));return tr};
  const DRAW={
    email(){
      const pin=el('p','ap-pin'),s=el('span');s.append(el('b','','You'),' Lead with the plane. It is the line people repeat.');pin.append(el('i','','1'),s);
      return [el('h4','','Bookings that work on a plane.'),el('p','',say('From Thursday, you can book, change and cancel a table without a connection.')),
        el('p','','In a tunnel, on a flight, at the back of the restaurant. It saves on your phone, and catches up when you are back.'),pin,
        el('p','','$12 a month. Nothing to turn on.')];
    },
    sheet(){
      const t=el('table'),h=el('thead'),b=el('tbody');
      h.append(cells(['Price','People','A month'],'th'));
      [['$9','4,100','$36,900'],['$12','3,977','$47,724'],['$15','2,952','$44,280']].forEach((r,i)=>{const tr=cells(r,'td');if(i===1)tr.className='ap-best';b.append(tr)});
      t.append(h,b);
      const pin=el('p','ap-pin'),s=el('span');s.append(el('b','','Pill'),' 3 in 100 leave at $12. 28 in 100 leave at $15.');pin.append(el('i','','1'),s);
      return [el('h4','','What each price brings in'),t,pin];
    },
    deck(){
      const one=(a,b)=>{const s=el('div','ap-slide');s.append(el('b','',a),el('span','',say(b)));return s};
      return [one('May in four slides','Booking app'),one('4.2 ships on '+day,'Bookings that work without a connection'),one('$12 a month','29% more, for 3 people in every 100')];
    },
  };
  function show(k,pressed){
    file=k;docT.textContent=FILES[k][0];docR.textContent=FILES[k][2];
    paper.dataset.kind=k;paper.replaceChildren(...DRAW[k]());
    doc.hidden=false;win.classList.remove('ap-solo');
    if(pressed){win.classList.add('ap-open');live.textContent=FILES[k][0]+', '+FILES[k][2];if(narrow.matches||matchMedia('(max-width:1180px)').matches)$('#ap-x').focus({preventScroll:true})}
  }
  $('#ap-x').onclick=()=>{win.classList.remove('ap-open');win.classList.add('ap-solo');doc.hidden=!matchMedia('(max-width:1180px)').matches;title.scrollIntoView({block:'nearest'})};
  // ----------
  for(const b of $$('button',list))b.onclick=()=>thread(THREADS.findIndex(t=>t.name===b.dataset.thread),true);
  for(const b of $$('.ap-nav button',win))b.onclick=()=>{
    if(b.dataset.to==='inbox')inbox(true);else if(b.dataset.to==='wiki')wiki(true);
    else{pane='list';mark()}
  };
  for(const b of $$('.ap-file',body))b.onclick=()=>show(b.dataset.file,true);
  Harp.on(i=>thread(i,true));
  Harp.set(at);
}
