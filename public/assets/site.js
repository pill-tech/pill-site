(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// workbook.js
// A one-sheet, store-only OOXML workbook. Inline strings keep user edits literal.
// The visitor's private UI annotation is deliberately excluded from the export.
function workbook(items) {
  const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const spreadsheet='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  function link(type,target){
    return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+office+'/'+type+'" Target="'+target+'"/></Relationships>'
  }
  const rows = [['Receipt','Date','Amount','Statement','Category'], ...items]
  const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\u0000-\u001f]/g, '')
  const body=rows.map((values,i)=>{
    const cells = values.map((value,j)=>{
      const address = String.fromCharCode(65+j)+(i+1)
      return '<c r="'+address+'"'+(typeof value==='number' ? '><v>'+value+'</v>' :
        ' t="inlineStr"><is><t xml:space="preserve">'+escape(value)+'</t></is>')+'</c>'
    }).join('')
    return '<row r="'+(i+1)+'">'+cells+'</row>'
  }).join('')
  const types='application/vnd.openxmlformats-officedocument.spreadsheetml.'
  const files={
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Override PartName="/xl/workbook.xml" ContentType="'+types+'sheet.main+xml"/>'+
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+types+'worksheet+xml"/></Types>',
    '_rels/.rels':link('officeDocument','xl/workbook.xml'),
    'xl/workbook.xml':'<workbook xmlns="'+spreadsheet+'" xmlns:r="'+office+'"><sheets><sheet name="Receipts" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':link('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+spreadsheet+'"><cols><col min="1" max="5" width="22" customWidth="1"/></cols><sheetData>'+body+'</sheetData></worksheet>'
  }
  const enc=new TextEncoder()
  const parts=[],index=[]
  let offset=0, length=0
  const u16=x=>[x&255,x>>>8&255]
  const u32=x=>[...u16(x),...u16(x>>>16)]
  for(const [name,text] of Object.entries(files)){
    const data=enc.encode(text), path=enc.encode(name)
    let crc=-1
    for(const byte of data){
      crc^=byte
      for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
    }
    const meta=[20,0,0,0,0,0,0,0,33,0,...u32(~crc),...u32(data.length),...u32(data.length),...u16(path.length),0,0]
    const header=new Uint8Array([80,75,3,4,...meta,...path])
    const record=new Uint8Array([80,75,1,2,20,0,...meta,0,0,0,0,0,0,0,0,0,0,...u32(offset),...path])
    parts.push(header,data)
    index.push(record)
    offset+=header.length+data.length
    length+=record.length
  }
  const end=new Uint8Array([80,75,5,6,0,0,0,0,...u16(index.length),...u16(index.length),...u32(length),...u32(offset),0,0])
  return new Blob([...parts,...index,end],{type:types+'sheet'})
}

// site.js
// The home page's demos, sharing one scope with workbook.js, mind.js, dial.js, tools.js and projects.js; $ and $$ come from the build. The bar's theme and menu are top.js.
function animate(element, name) {
  element.classList.remove(name);
  void element.offsetWidth;
  element.classList.add(name);
}

const reduced=matchMedia('(prefers-reduced-motion: reduce)')

function choose(group, panels){
  const controls=$$(group)
  controls.forEach((b,i)=>b.onclick=()=>{
    controls.forEach((btn,j)=>btn.setAttribute('aria-pressed',i===j))
    $$(panels).forEach((el,j)=>{
      el.hidden=i!==j
      if(i===j)animate(el,'selected')
    })
  })
}
choose('#outcomes .choices button','.plans article')
choose('#files button','.book > *')

// Rev 13 only adds rows. Personal fields never come from the proposal.
const receipts=[
  ['Taxi','14 Nov',38.50,'','Travel'],
  ['Hotel','21 Nov',412,400,'Travel'],
  ['Hosting','1 Nov',29,29,'Software'],
  ['Courier','3 Nov',86,86,'Shipping'],
  ['Printer','9 Nov',240,240,'Office'],
  ['Boxes','12 Nov',164.20,164.20,'Supplies']
]
const fees=[['Bank fee','27 Nov',8.50,8.50,'Fees'],['Bank fee','30 Nov',12,12,'Fees']]
let accepted=false
function entries(){return accepted ? receipts.concat(fees) : receipts}
function renderBook(){
  $('#entries').replaceChildren(...entries().map((item,i)=>{
    const row=document.createElement('tr')
    if(i>=receipts.length)row.classList.add('added')
    ;[i+2,...item].forEach((value,j)=>{
      const cell=row.insertCell()
      if(j===5 && i===4){
        const edit=document.createElement('input')
        edit.id='category'
        edit.maxLength=26
        edit.autocomplete='off'
        edit.setAttribute('aria-label','E6, printer category')
        edit.value=value
        edit.onfocus=()=>edit.select()
        edit.oninput=()=>{receipts[4][4]=edit.value;$('#kept').textContent=edit.value||'Blank'}
        cell.append(edit)
      }else {
        cell.textContent=(j===3||j===4)&&value!=='' ? value.toFixed(2) : value
        if(i<2&&j===4)cell.className='flag'
      }
    })
    return row
  }))
  $('#revision').textContent=accepted?'Rev 13 accepted':'Rev 13 proposed'
  $('#rev').textContent=accepted?'Rev 13':'Rev 12'
  $('#apply').textContent=accepted?'Undo revision':'Accept Rev 13'
}
renderBook()
$('#compareBtn').onclick=()=>{
  const open=$('#compare').hidden
  $('#compare').hidden=!open
  $('#compareBtn').setAttribute('aria-expanded',open)
  $('#compareBtn').textContent=open?'Close':'Compare'
}
$('#apply').onclick=()=>{
  accepted=!accepted
  renderBook()
  $('#editStatus').textContent=$('#revision').textContent+'. Your E6 edit and D2 note are kept.'
}
function pin(open){
  $('#annotation').hidden=!open
  $('#pin').setAttribute('aria-expanded',open)
  if(open){$('#note').value=$('#saved').textContent;$('#note').focus();$('#note').select()}
  else $('#pin').focus()
}
$('#pin').onclick=()=>pin($('#annotation').hidden)
$('#annotation').onsubmit=e=>{
  e.preventDefault()
  if(!$('#note').value.trim())return
  $('#saved').textContent=$('#note').value.trim()
  pin(false)
}
$('#annotation').onkeydown=e=>{if(e.key==='Escape')pin(false)}
$('#export').onclick=()=>{
  const a=document.createElement('a')
  a.href=URL.createObjectURL(workbook(entries()))
  a.download='November close.xlsx'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}

// mind.js
// They sort it out. The list is the jobs between the jobs, and beside it is what four threads of the project made.
// data-n on .mn-work is how many of the four jobs are done (mind.css draws each state), and the page is written with all four
// done and the ask waiting. As the section is first seen they are gone through once, each crossed out as its thread does it.
// Then one thing is left to do, and it is the one that is yours: say yes. With reduced motion nothing plays.
{
  const work=$('#mind .mn-work');
  if(work){
    const rows=$$('.mn-list li',work),jobs=rows.slice(0,-1),yours=rows[rows.length-1];
    const ask=$('#mn-ask'),yes=$('#mn-yes'),again=$('#mn-again'),live=$('#mn-live');
    const fresh=$('.mn-new',work),count=$('.mn-inbox .cnt',work);
    const ASK=ask.textContent,QUIET='Nothing needs you yet.',SAID='Set for Friday at 9:00. Nothing else needs you.';
    const ALL=jobs.length;
    let n=ALL,timer=0,wait=null;
    // The list, what was made and Inbox change together, so what is read is what is shown.
    const show=(k,said)=>{
      n=k;work.dataset.n=k;
      if(said)work.dataset.yes='';else delete work.dataset.yes;
      jobs.forEach((r,i)=>r.classList.toggle('mn-done',i<k));
      // What arrived last time goes with the state it arrived in, so a second run starts as the first did.
      if(k<2)fresh.classList.remove('mn-in');
      if(k<ALL){count.classList.remove('mn-in');yes.classList.remove('mn-in')}
      yours.classList.toggle('mn-done',!!said);
      again.hidden=!said;
      const text=said?SAID:k<ALL?QUIET:ASK;
      if(ask.textContent!==text)ask.textContent=text;
    };
    // Set without being drawn changing: for the moment it waits just out of sight.
    const quiet=k=>{work.classList.add('mn-still');show(k);void work.offsetWidth;work.classList.remove('mn-still')};
    const stop=()=>clearTimeout(timer);
    // From nothing done, one job at a time, to the ask. The whole of it is over in under five seconds: it starts on its own,
    // and nothing that does should run longer than that without a way to stop it.
    // Asked for again, the ask is said again as it returns; on the first run it is already on the page to be read.
    const play=(first,again)=>{
      stop();
      const step=()=>{
        if(n>=ALL)return;
        show(n+1);
        if(n===2)animate(fresh,'mn-in');
        if(n===ALL){animate(count,'mn-in');animate(yes,'mn-in');if(again)live.textContent=ASK}
        else timer=setTimeout(step,1150);
      };
      show(0);
      timer=setTimeout(step,first);
    };
    const wake=()=>{if(wait){wait();wait=null}};
    yes.addEventListener('click',()=>{
      wake();stop();show(ALL,true);
      live.textContent=SAID;
      // The button has gone: the one that takes its place takes the focus.
      again.focus({preventScroll:true});
    });
    again.addEventListener('click',()=>{
      live.textContent='';
      if(reduced.matches){show(ALL);yes.focus({preventScroll:true});return}
      // It hides itself, so the line it stood in keeps the focus while the jobs are gone through again.
      ask.tabIndex=-1;ask.focus({preventScroll:true});
      play(350,true);
    });
    if(!reduced.matches&&'IntersectionObserver' in window&&work.getBoundingClientRect().top>innerHeight){
      let armed=false;
      // A window that shows the whole page at once is a picture being taken of it: nothing is set back or played for that.
      const whole=()=>innerHeight>=document.documentElement.scrollHeight-4;
      // Set back to the start only while it is still wholly out of sight, so a page that is jumped to shows it as written.
      // If it leaves again without having been seen, it is put back as written.
      const near=new IntersectionObserver(([e])=>{
        if(!wait)return;
        const top=e.boundingClientRect.top;
        if(e.isIntersecting&&top>=innerHeight&&!armed&&!whole()){armed=true;quiet(0)}
        else if(armed&&(whole()||!e.isIntersecting&&top>0)){armed=false;quiet(ALL)}
      },{rootMargin:'0px 0px 70% 0px'});
      const seen=new IntersectionObserver(([e])=>{
        if(!wait||!e.isIntersecting)return;
        const was=armed&&!whole();
        // Not played: put back as written before the wait ends (wake only does that while it is still set back).
        if(!was&&armed){armed=false;quiet(ALL)}
        armed=false;wake();
        if(was)play(400);
      // Seen as soon as its first 80px are on screen, at any size: a list taller than the screen is never left waiting.
      },{rootMargin:'0px 0px -80px 0px',threshold:0});
      // A hand on it before it has played keeps what the hand asked for.
      wait=()=>{near.disconnect();seen.disconnect();if(armed){armed=false;quiet(ALL)}};
      near.observe(work);seen.observe(work);
    }
    // A page being printed shows it as written: never caught halfway through.
    addEventListener('beforeprint',()=>{wake();if(n<ALL){stop();show(ALL)}});
  }
}
// The same scene seen the other way: what the threads made, or the calls they made to do it.
{
  const ways=$$('.mn-ways button'),how=$('.mn-how'),pieces=$('.mn-pieces'),scene=$('.mn-scene');
  ways.forEach((b,i)=>b.onclick=()=>{
    // The scene keeps its height, so nothing under it moves as the two change places.
    if(!scene.style.minHeight)scene.style.minHeight=scene.offsetHeight+'px';
    ways.forEach(o=>o.setAttribute('aria-pressed',String(o===b)));
    how.hidden=!i;pieces.hidden=!!i;
  });
  addEventListener('resize',()=>{if(scene)scene.style.minHeight=''},{passive:true});
}

// dial.js
// The dial. The range input is the control and the pill follows it: drag the seam, or tap a kind of work to flip it.
// The pill fills with red as kinds of work are let go (--n, dial.css): empty when everything waits, full when everything runs.
// Each project keeps its own setting, and says what each kind of work is for that project: the same six as in the demo above.
const scope=$('#scope')
const dialIn=$('#dial-in')
const dialBox=$('.dial')
const dialCells=$$('.dial .c')
// For each project: where its dial stands, then for each kind what happens when it runs on its own and the same thing waiting for you.
const autonomy=[
  [2,[
    ['38 statements matched to the ledger overnight.','“Match 38 statements?” waits for you.'],
    ['Annual meeting slides, built from the Q3 letter.','Each slide waits for your review.'],
    ['The Q3 letter posts to the investor portal at nine.','The Q3 letter is ready, and waits for your yes.'],
    ['Every investor question is answered the same day.','Each reply waits as a draft for you to send.'],
    ['The $4,800 renewal is checked against last year, then paid.','“Pay the $4,800 renewal?” waits for you.']]],
  [3,[
    ['Crash reports sorted and dependencies updated overnight.','“Update the dependencies?” waits for you.'],
    ['Nine help-center screenshots retaken for release 4.2.','Each screenshot waits for your review.'],
    ['A customer reports a bug at 3 a.m. The fix is live by 3:40.','The fix is ready, and waits for your yes.'],
    ['The launch email reaches 12,400 customers on the hour.','The launch email waits as a draft for you to send.'],
    ['The hosting bill is checked against last month, then paid.','“Pay the hosting bill?” waits for you.']]],
  [2,[
    ['Call sheets, permits and file names kept in order.','“Send tomorrow’s call sheet?” waits for you.'],
    ['Three routes for the key visual, set in every ad size.','Each route waits for your review.'],
    ['The landing page goes up the hour the film does.','The landing page is ready, and waits for your yes.'],
    ['12 creator briefs go out as each contract is signed.','Each brief waits as a draft for you to send.'],
    ['The music fee is checked against the budget, then paid.','“Pay the music fee?” waits for you.']]],
  [1,[
    ['412 nights of sleep data cleaned and backed up.','“Clean 412 nights of data?” waits for you.'],
    ['Figure 2 redrawn with the whole range on its axis.','Each figure waits for your review.'],
    ['The code and data are published with the paper.','The package is ready, and waits for your yes.'],
    ['Co-authors get the new draft the day it changes.','Each email waits as a draft for you to send.'],
    ['140 participants are checked against the list, then paid.','“Pay 140 participants?” waits for you.']]],
  [3,[
    ['Stock counted and shipping labels printed by nine.','“Print today’s shipping labels?” waits for you.'],
    ['All 18 autumn pieces shot, cropped and sized.','Each product photo waits for your review.'],
    ['The autumn collection goes live as the photos land.','The collection is ready, and waits for your yes.'],
    ['Restock dates go to every customer who asked.','Each reply waits as a draft for you to send.'],
    ['The $312 clay order is checked against stock, then paid.','“Pay $312 for clay and glaze?” waits for you.']]],
  [1,[
    ['Replies tallied and the seating plan kept in step.','“Update the seating plan?” waits for you.'],
    ['Menu cards and place cards set in your colors.','Each card waits for your review.'],
    ['The website shows the new hotel rooms the same day.','The update is ready, and waits for your yes.'],
    ['Every supplier hears the final count of 94.','Each message waits as a draft for you to send.'],
    ['Three deposits are checked against the budget, then paid.','“Pay the three deposits?” waits for you.']]],
]
const SAY=['Everything waits for your yes.','Routine tasks run on their own.','Routine tasks and visuals run on their own.','Only messages and money wait for you.','Only money waits for you.','Everything runs on its own.']
const dialSay=$('#dial-say b')
let dialN=+dialBox.dataset.n||0, dialOf=-1, demo=null, travel=0
// The picture and the control change together, so what is read out is always what is shown.
// The sentence over the pill opens with "At this setting," and carries on with the same words the control reads out.
function showDial(v,quietly){
  const changed=v!==dialN
  // The fill and the handle travel to a new setting (.move, dial.css), and only then: not when the window changes its layout.
  if(changed&&!quietly){dialBox.classList.add('move');clearTimeout(travel);travel=setTimeout(()=>dialBox.classList.remove('move'),900)}
  else if(quietly){clearTimeout(travel);dialBox.classList.remove('move')}
  dialN=v;dialBox.dataset.n=v;dialBox.style.setProperty('--n',v)
  dialCells.forEach((c,i)=>c.classList.toggle('run',i<v))
  dialIn.value=v;dialIn.setAttribute('aria-valuetext',SAY[v])
  dialSay.textContent=SAY[v][0].toLowerCase()+SAY[v].slice(1)
  if(changed&&!quietly)animate(dialSay,'tick')
}
// The open project's own setting and its own words. projects.js calls this when the project is changed in the demo above.
function dial(){
  const i=Math.max(0,scope.selectedIndex)
  if(i!==dialOf){
    dialOf=i
    autonomy[i][1].forEach(([run,wait],k)=>{$('.r',dialCells[k]).textContent=run;$('.w',dialCells[k]).textContent=wait})
    endDemo()
  }
  showDial(autonomy[i][0])
}
const setDial=v=>{
  v=Math.max(0,Math.min(dialCells.length,Math.round(v)))
  dialIn.value=v
  if(v===dialN)return
  autonomy[dialOf][0]=v
  showDial(v);dialBox.classList.add('used')
}
// As the pill is first seen it fills on its own, one kind of work at a time, up to the project's setting: letting go, acted out.
// It is only set back to empty while it waits just out of sight, so a page that is captured whole, or jumped to, shows the setting it is written with.
// A hand on the dial ends that at once and keeps what is showing. With reduced motion it is simply at its setting.
function endDemo(){ if(demo===null)return; clearTimeout(demo.timer); demo.near.disconnect(); demo.seen.disconnect(); dialBox.classList.remove('still'); dialBox.classList.add('shown'); demo=null }
const quiet=v=>{dialBox.classList.add('still');showDial(v,true);void dialBox.offsetWidth;dialBox.classList.remove('still')}
scope.onchange=dial
dial()
if(!reduced.matches&&'IntersectionObserver' in window&&dialBox.getBoundingClientRect().top>innerHeight){
  const caps=$('.caps',dialBox)
  demo={timer:0,armed:false,
    near:new IntersectionObserver(([e])=>{
      if(!demo)return
      const below=e.boundingClientRect.top>0
      if(e.isIntersecting&&below&&!demo.armed){demo.armed=true;quiet(0)}
      else if(!e.isIntersecting&&below&&demo.armed){demo.armed=false;quiet(autonomy[dialOf][0])}
    },{rootMargin:'0px 0px 70% 0px'}),
    seen:new IntersectionObserver(([e])=>{
      if(!demo||!e.isIntersecting)return
      demo.seen.disconnect();demo.near.disconnect()
      const home=autonomy[dialOf][0]
      const step=()=>{if(!demo)return;if(dialN<home){showDial(dialN+1);demo.timer=setTimeout(step,520)}else endDemo()}
      demo.timer=setTimeout(step,demo.armed?350:0)
    },{threshold:Math.min(.6,.7*innerHeight/Math.max(1,caps.offsetHeight))}),
  }
  demo.near.observe(caps);demo.seen.observe(caps)
}else dialBox.classList.add('shown')

dialIn.addEventListener('input',()=>{endDemo();setDial(+dialIn.value)})
// Reached by keyboard while it still waits out of sight, it is at the project's setting, not set back.
dialIn.addEventListener('focus',()=>{if(demo&&demo.armed){const home=autonomy[dialOf][0];endDemo();showDial(home)}else endDemo()})

// Where along the pill the pointer is, 0 to 1: across it on a wide screen, down it on a narrow one (dial.css stands the pill up under 1200px).
{
  const caps=$('.caps',dialBox),wide=matchMedia('(min-width:1200px)')
  const along=e=>{const r=caps.getBoundingClientRect();return wide.matches?(e.clientX-r.left)/r.width:(e.clientY-r.top)/r.height}
  let down=null
  dialBox.addEventListener('pointerdown',e=>{
    if(e.button||e.target===dialIn)return
    endDemo()
    const grip=!!e.target.closest('.grip')
    down={id:e.pointerId,x:e.clientX,y:e.clientY,drag:grip,cell:dialCells.indexOf(e.target.closest('.c')),from:dialN}
    if(grip)dialBox.classList.add('drag')
    try{dialBox.setPointerCapture(e.pointerId)}catch(_){}
  })
  dialBox.addEventListener('pointermove',e=>{
    if(!down||e.pointerId!==down.id)return
    if(!down.drag){
      // On a narrow touch screen a finger moving down the pill is scrolling the page: only the handle drags there.
      if(e.pointerType==='touch'&&!wide.matches)return
      if(Math.hypot(e.clientX-down.x,e.clientY-down.y)<8)return
      down.drag=true;dialBox.classList.add('drag')
    }
    setDial(along(e)*dialCells.length)
  })
  const end=e=>{
    if(!down||e.pointerId!==down.id)return
    // A tap flips that kind of work, and takes with it whatever the order says must follow.
    if(e.type==='pointerup'&&!down.drag&&down.cell>=0)setDial(down.cell<dialN?down.cell:down.cell+1)
    // A hand that moved the setting commits it, as a keyboard does: one change event, which is what the page's counter reads (data-demo-change).
    if(dialN!==down.from)dialIn.dispatchEvent(new Event('change',{bubbles:true}))
    // The control keeps the focus, so the arrow keys carry on from where the hand left it. No ring for a hand: that is for the keyboard.
    if(e.type==='pointerup'){dialBox.classList.add('ptr');dialIn.focus({preventScroll:true})}
    down=null;dialBox.classList.remove('drag')
  }
  dialBox.addEventListener('pointerup',end)
  dialBox.addEventListener('pointercancel',end)
  const keys=()=>dialBox.classList.remove('ptr')
  dialIn.addEventListener('keydown',keys)
  dialIn.addEventListener('blur',keys)
}

// tools.js
// The catalogue: a tool shows what a thread can do with it. The last place is the tool that is not there yet:
// its example is the one message that adds it, typed out, and what comes of it.
{
  const apps=$$('.apps button'),example=$('#example'),plug=$('#plug'),ask=$('#plug-ask');
  const words=ask.textContent;
  // Both timers are kept: a click that comes before the last letter stops the old run whole, so it never ends one early.
  let typing=0,finish=0;
  const stop=()=>{clearInterval(typing);clearTimeout(finish)};
  const write=()=>{
    stop();
    plug.classList.remove('typing','done');
    ask.textContent=words;
    if(reduced.matches)return;
    let n=0;
    ask.textContent='';
    plug.classList.add('typing');
    typing=setInterval(()=>{
      ask.textContent=words.slice(0,++n);
      if(n<words.length)return;
      clearInterval(typing);
      finish=setTimeout(()=>{plug.classList.remove('typing');plug.classList.add('done')},320);
    },24);
  };
  for(const app of apps){
    app.onclick=()=>{
      const own=app.classList.contains('own');
      for(const other of apps)other.setAttribute('aria-pressed',String(other===app));
      example.hidden=own;plug.hidden=!own;
      if(own)write();
      else{stop();example.textContent=app.dataset.example;animate(example,'selected')}
    };
  }
}
// The whole catalogue by name: a kind of work shows its own, and the last button shows every one.
{
  const kinds=$$('.wl-by button'),wall=$('.wl-all'),names=$$('li',wall);
  for(const k of kinds)k.onclick=()=>{
    for(const o of kinds)o.setAttribute('aria-pressed',String(o===k));
    for(const n of names)n.classList.toggle('on',k.dataset.kind==='all'||n.dataset.kind===k.dataset.kind);
    animate(wall,'selected');
  };
}

// projects.js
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

// inside.js
// The capsule and its label are one thing: a word pressed in the capsule opens its line on the label, and the line that is open is
// lit in the capsule. The lines open one at a time, as the page is written with one open. The capsule is shut until it is seen.
{
  const cap=$('#inside .in-cap'),lines=$$('#inside details'),words=$$('#inside .in-cap button');
  if(cap&&lines.length){
    const light=()=>{
      const on=lines.find(d=>d.open);
      for(const w of words){
        const lit=!!on&&w.dataset.in===on.dataset.in;
        w.toggleAttribute('data-lit',lit);w.setAttribute('aria-pressed',String(lit));
      }
    };
    for(const d of lines)d.addEventListener('toggle',()=>{
      if(d.open)for(const o of lines)if(o!==d)o.open=false;
      light();
    });
    for(const w of words)w.onclick=()=>{
      const line=lines.find(d=>d.dataset.in===w.dataset.in);
      line.open=true;
      // Under one another, the label is out of sight: it comes to the line that was opened.
      if(matchMedia('(max-width:999px)').matches)line.scrollIntoView({block:'center',behavior:reduced.matches?'auto':'smooth'});
    };
    light();
    if(!reduced.matches&&'IntersectionObserver' in window&&cap.getBoundingClientRect().top>innerHeight){
      const whole=()=>innerHeight>=document.documentElement.scrollHeight-4;
      const near=new IntersectionObserver(([e])=>{
        const below=e.boundingClientRect.top>0;
        if(e.isIntersecting&&below&&e.boundingClientRect.top>=innerHeight&&!whole())cap.classList.add('in-shut');
        else if(!e.isIntersecting&&below)cap.classList.remove('in-shut');
      },{rootMargin:'0px 0px 70% 0px'});
      const seen=new IntersectionObserver(([e])=>{if(e.isIntersecting){near.disconnect();seen.disconnect();cap.classList.remove('in-shut')}},{threshold:.42});
      near.observe(cap);seen.observe(cap);
      addEventListener('beforeprint',()=>cap.classList.remove('in-shut'));
    }
  }
}

}catch(e){setTimeout(()=>{throw e})}
})();
(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// threads.data.js
// The threads of one project, the Booking app: every strand of the harp is one of these (harp.js), and each opens in the window
// under it (app.js). A line is: title | the AI that runs it | what it last said. They are one mind, so they agree: version 4.2,
// offline mode, Thursday at 9:00, $12 a month. Change one of those here and change it everywhere it is said.
// The AI: c Claude, o ChatGPT, g Gemini, m Muse, n OpenCode, p Pi.
const THREADS=`
Offline mode|c|It is in. A booking saves without a connection and syncs when it is back.
Sync conflicts|c|Two people take the last table: the first keeps it, the second is told at once.
Crash on older phones|o|Found it, in how a date was read. Fixed, and tried on six phones.
Slow search|c|Searching a year of bookings now takes a tenth of a second.
Calendar export|n|Works with Google, Apple and Outlook.
Apple Pay|c|Built. Another AI is reading the payment code before it goes in.
Card retries|c|A card that fails is tried again after 3 days, then after 7.
Quiet hours|o|No alerts after ten at night, unless the booking is for tomorrow.
Passkey sign-in|c|Done. Passwords still work for anyone who prefers them.
Dark mode|g|Every screen checked. Two greys were too close, and are fixed.
Large text|o|31 of 34 places hold at the largest size. The map is left.
Database move|c|Rehearsed twice on a copy. Planned for Sunday at 4:00.
Website widget|n|A restaurant can paste one line and take bookings.
Table planner|m|You can drag two tables together, and the count follows.
Waiting list|c|A cancelled table goes to the first in line within a minute.
Photo loading|p|Photos now arrive small first, then sharp.
Test run 4.2|o|All tests pass. Two that failed by chance were rewritten.
Checkout walkthrough|o|Paid as a customer would, on a phone and a laptop. It works.
Second opinion|g|Read the whole of 4.2. One question, answered by Sync conflicts.
Beta build|p|With 40 testers since Monday. Three reports, all fixed.
iPhone build|c|Signed, and waiting for 4.2 to be released.
Android build|c|Signed, and waiting for 4.2 to be released.
Release 4.2|c|Everything is in. Ship it on Thursday at 9:00?
Rollback plan|c|If 4.2 misbehaves, the last version is back in four minutes.
Uptime alerts|n|Watching. Thursday morning is marked as a release.
Release notes|g|Written from what was merged: offline mode first, then the fixes.
Help center|g|Nine pages now cover offline mode. Two old pictures replaced.
Support replies|m|Told 23 people who asked for offline mode that it arrives Thursday.
Refund rules|c|Rewritten in plain words. Legal wording kept underneath.
Bug inbox|o|Six reports today. Four were one bug, and it is fixed in 4.2.
Common questions|g|“Does it work on a plane?” From Thursday, yes.
Setup guide|m|Cut from twelve steps to five.
Video captions|g|In English, Spanish and German.
Restaurant training|m|A ten-minute lesson for new staff, with a quiz.
App Store page|g|New pictures are in, and appear on Thursday with 4.2.
Google Play page|g|The same pictures, cut to its sizes.
App icon|m|Three to choose from. The second reads best when it is small.
Launch email|m|Ready for 8,200 people. Goes at 9:05 on Thursday, once 4.2 is live.
Launch post|m|“Bookings that work on a plane.” Waits for your yes.
Launch film|g|40 seconds, no voice. Opens in a tunnel, with no signal.
Press note|c|One page, with two pictures. Held until Thursday.
Home page|c|The first line now says offline. Goes live with 4.2.
Pricing page|c|$12 a month, on the page and in both stores.
Search words|g|“Offline booking app” has room. The new page is written for it.
Newsletter|m|May’s letter leads with offline mode, and links to the film.
Partner emails|m|Eleven drafts, each naming the partner’s own city.
Social pictures|g|Six sizes, from the same phone picture as the store.
Ads|g|Paused until Thursday, so nobody sees the old screens.
Brand guide|m|Added: say “without a connection”, never “offline-first”.
Translations|g|Spanish and German are done. French is being read by a person.
Podcast notes|m|Five points for Friday, and one honest answer about price.
Customer stories|c|Two people said yes to being named. Drafts are with them.
Spring pricing|c|$12 a month keeps the most people. The working is in the sheet.
Yearly plan|c|$120 a year, two months free. The page says the same.
Pricing survey|o|212 answers. Most would pay more for offline mode.
May forecast|c|Redone with the $12 price. Cash lasts four months longer.
April books|c|Closed. Two receipts still need you.
Invoices|o|Three are late. Polite reminders are drafted.
Sales tax|c|Registered in two more states. Filings are in the calendar.
Server costs|n|Down by a fifth since Photo loading was finished.
Payroll dates|o|Paid on the 28th, because the 30th is a Saturday.
Investor update|c|Four slides, with the $12 price and Thursday’s release.
Board deck|g|Slide 6 follows the May forecast. It changed this morning.
Grant form|c|Two of nine questions need your own words.
Subscriptions we pay for|n|Found three nobody uses. Cancel them?
Terms of use|c|Offline copies are covered now. The change is marked.
Privacy page|c|Says what is kept on the phone, and for how long.
Restaurant contract|c|Their lawyer changed clause 4. Here is what that means.
Trademark|o|Nothing close in the US or the EU. The search is attached.
Cookie check|n|None set before you agree. Checked on every page.
Data requests|c|One person asked for their data. The file is ready to send.
Accessibility report|o|Written for the contract with the city.
Home screen|m|Tonight’s table comes first. Tried on five people.
Empty screens|m|Each one now says what to do next.
Booking flow|c|Four taps, down from seven.
Icons|m|Redrawn on one grid, 48 of them.
Colors for the map|g|Readable by people who do not see red and green apart.
Design review|g|Offline screens match the rest. One button moved.
Sound|m|A small one when a table is confirmed. Off by default.
Onboarding|m|Asks for one thing at a time now.
Print menu|g|A page a restaurant can print, with its booking code.
User interviews|c|Nine so far. The word they all use is “tunnel”.
Why people leave|o|The top reason was losing a booking with no signal.
Rivals|g|Two of five work offline. Neither can change a booking.
Usage report|o|Friday at seven is the busiest hour of the week.
Feature requests|c|Sorted into nine groups. Offline was first for a year.
City list|g|Lisbon and Austin next, by how many already ask.
Restaurant interviews|c|They want fewer phone calls. Waiting list answers that.
Survey for May|o|Six questions. Sent two weeks after 4.2, not before.
Prices elsewhere|g|Between $9 and $19 a month. $12 sits where you want it.
Lisbon launch|m|Forty restaurants to write to, in Portuguese.
Austin launch|m|Waits for Lisbon. The plan is the same, one month later.
Restaurant sign-ups|c|Seven this week. Each has had a welcome and a guide.
Hotel partnership|c|They want offline mode before they sign. Told them Thursday.
Festival week|g|Extra servers are booked for the 12th to the 19th.
Hiring a designer|c|Eleven applied. Four are worth your hour.
Contractor hours|o|April is added up and matches the invoices.
Team handbook|m|New page: how a release works, taken from this one.
Meeting notes|g|Tuesday’s decisions are in the Wiki. There were three.
Office move|o|The internet is booked for the day before.
Password clean-up|n|Two shared logins replaced with one for each person.
Backups|n|Restored one to be sure. It took nine minutes.
Security check|o|Read all of 4.2. Nothing to fix before Thursday.
After the release|c|From 9:00 on Thursday, watches for bugs and writes the fixes.
`.trim().split('\n').map(l=>{const [name,ai,said]=l.split('|');return {name,ai,said}});

// harp.js
// Every strand is a thread. The strands of the hero's field come down the page and are strung over the window, one for each of the
// project's threads (threads.data.js). Drawn across, they read out who each one is; pressed, one opens in the window (app.js).
// They are drawn as far down as the page has been read, and touch the window as it comes into view. With reduced motion they are
// simply there, and they do not move. Without this script the window stands on its own.
const Harp=(()=>{
  const sec=$('#app'),zone=$('.hp-zone'),canvas=$('.hp-c'),win=$('.ap-win'),say=$('.hp-say'),range=$('#hp-in');
  if(!sec||!zone||!canvas||!win||!canvas.getContext)return null;
  const g=canvas.getContext('2d'),root=document.documentElement;
  const still=matchMedia('(prefers-reduced-motion: reduce)'),dark=matchMedia('(prefers-color-scheme: dark)'),wide=matchMedia('(min-width:900.02px)');
  const N=THREADS.length,SEG=36,TONES=4,WEIGHTS=3;
  const MARK={c:['claude','Claude'],o:['openai','ChatGPT'],g:['gemini','Gemini'],m:['muse','Muse'],n:['opencode','OpenCode'],p:['pi','Pi']};
  // The same numbers every time, so the strands hang the same way on every visit.
  let seed=104;
  const R=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
  const S=THREADS.map((_,i)=>({u:(i+.5)/N,top:R(),bend:R(),drop:R(),kind:Math.floor(R()*TONES)*WEIGHTS+Math.floor(R()**1.3*WEIGHTS),late:R(),amp:0,since:0,lit:0,hz:4.6+3.6*R()}));
  let W=0,H=0,K=1,left=0,right=0,grown=0,at=-1,open=-1,raf=0,last=null,settled=false,ink=[],strong='#fff',hot='#ff4019';
  const paint=()=>{
    const light=(root.dataset.theme||(dark.matches?'dark':'light'))==='light';
    const pal=light?['196,43,8','255,64,25','90,92,84','40,41,38']:['255,64,25','255,102,58','255,184,148','244,244,241'];
    strong=light?'#121311':'#f4f4f1';
    // A strand is one of four colours in one of three weights, so the hundred are drawn as twelve strokes. (They come out of the field above
    // from nothing: the canvas is masked at its top, app.css.)
    ink=pal.flatMap(c=>[[.4,.9],[.6,1.15],[.85,1.5]].map(([al,w])=>[`rgba(${c},${al})`,w]));
  };
  const layout=()=>{
    const s=sec.getBoundingClientRect(),z=zone.getBoundingClientRect(),b=win.getBoundingClientRect(),f=$('.hero .field').getBoundingClientRect();
    const over=wide.matches?Math.min(230,f.height*.27):0;
    W=root.clientWidth;left=b.left;right=b.right;
    const top=wide.matches?-over:z.top-s.top;
    H=Math.round(b.top-s.top-top);
    K=Math.min(devicePixelRatio||1,2);
    canvas.style.top=top+'px';canvas.style.width=W+'px';canvas.style.height=H+'px';
    canvas.width=Math.round(W*K);canvas.height=Math.round(H*K);
    const cx=wide.matches?f.left+f.width*.5:W/2,r=wide.matches?f.width*.33:W*.2,pad=Math.min(30,b.width*.05);
    for(const q of S){
      const x1=b.left+pad+(b.width-2*pad)*q.u,x0=cx+r*((q.u*2-1)*.5+(q.top-.5)*1.05);
      // Where the words are, on the left, they stay with the fall for longer and cross under them.
      const far=1-q.u,a=wide.matches?.5+.05*q.bend+.33*far:.3+.16*q.bend,c=wide.matches?.7+.05*q.drop+.13*far:.56+.16*q.drop,sway=(q.bend-.5)*r*.7;
      q.x=new Float32Array(SEG+1);q.y=new Float32Array(SEG+1);q.x1=x1;
      for(let k=0;k<=SEG;k++){
        const t=k/SEG,m=1-t,A=m*m*m,B=3*m*m*t,C=3*m*t*t,D=t*t*t;
        q.x[k]=A*x0+B*(x0+sway)+C*x1+D*x1;q.y[k]=(B*a+C*c+D)*H;
      }
    }
    paint();
  };
  const trace=(q,now)=>{
    const end=Math.max(0,Math.min(1,grown*1.22-q.late*.22))*SEG,n=Math.floor(end);
    if(end<=0)return;
    const s=(now-q.since)/1000,swing=q.amp&&s>0?q.amp*Math.exp(-2.7*s)*Math.cos(6.283*q.hz*s):0;
    const px=k=>q.x[k]+(swing?swing*Math.sin(Math.PI*Math.pow(k/SEG,1.7)):0);
    g.moveTo(px(0),q.y[0]);
    for(let k=1;k<=n;k++)g.lineTo(px(k),q.y[k]);
    if(n<SEG){const f=end-n;g.lineTo(px(n)+(px(n+1)-px(n))*f,q.y[n]+(q.y[n+1]-q.y[n])*f)}
  };
  const strand=(q,now,color,width,alpha)=>{g.beginPath();trace(q,now);g.globalAlpha=alpha;g.strokeStyle=color;g.lineWidth=width;g.stroke();g.globalAlpha=1};
  const draw=now=>{
    g.setTransform(K,0,0,K,0,0);g.clearRect(0,0,W,H);g.lineJoin='round';g.lineCap='butt';
    ink.forEach(([color,width],k)=>{g.beginPath();for(const q of S)if(q.kind===k)trace(q,now);g.strokeStyle=color;g.lineWidth=width;g.stroke()});
    for(const q of S)if(q.lit>now)strand(q,now,hot,2.2,Math.min(1,(q.lit-now)/700));
    const i=at<0?open:at;
    if(i>=0&&grown>=1){if(open>=0&&open!==i)strand(S[open],now,strong,1.6,.9);strand(S[i],now,strong,2.4,1)}
  };
  // Drawn only while something moves: a strand that is plucked rings for about two seconds and is still again. A machine that cannot keep up
  // with that (ten frames in a row over 34ms) stops ringing them: they still light, and still say who they are.
  let before=0,late=0,tired=false;
  const frame=now=>{
    raf=0;draw(now);
    if(!tired&&before&&now-before<400){late=now-before>34?late+1:0;if(late===10){tired=true;for(const q of S)q.amp=0;draw(now)}}
    before=now;
    let busy=false;
    for(const q of S)if(q.amp){if(now-q.since>1900)q.amp=0;else busy=true}
    for(const q of S)if(q.lit>now)busy=true;
    if(busy)raf=requestAnimationFrame(frame);else before=0;
  };
  const ask=()=>{if(!raf)raf=requestAnimationFrame(frame)};
  const pluck=(i,force)=>{if(still.matches||tired)return;const q=S[i];q.amp=(i%2?-1:1)*force;q.since=performance.now()};
  // Who the strand is, and what it last said, on a capsule the strand runs through.
  const label=i=>{
    const t=THREADS[i],q=S[i],[file,ai]=MARK[t.ai];
    $('img',say).src='/assets/'+file+'.svg';$('img',say).alt=ai;$('b',say).textContent=t.name;$('span',say).textContent=t.said;
    // As wide as its longest line: words that wrap leave no empty end.
    say.style.width='';
    const r=document.createRange(),edges=[];
    for(const n of $$('b,span',say)){r.selectNodeContents(n.firstChild);for(const q of r.getClientRects())edges.push(q.right)}
    const spare=$('p',say).getBoundingClientRect().right-Math.max(...edges);
    if(spare>1)say.style.width=Math.ceil(say.offsetWidth-spare)+1+'px';
    // It stands over its strand and clear of the window's two corners; on a phone it keeps to the middle and only leans toward it.
    const w=say.offsetWidth,edge=W>760?28:10,lean=W>760?q.x1-w/2:(W-w)/2+(q.x1-W/2)*.3,x=Math.max(left+edge,Math.min(right-edge-w,lean));
    say.style.transform=`translateX(${Math.round(x)}px)`;
  };
  const point=(i,force=0)=>{
    if(i===at&&!force)return;
    at=i;label(i<0?open:i);
    if(i>=0){range.value=i;range.setAttribute('aria-valuetext',THREADS[i].name+'. '+THREADS[i].said)}
    if(force)pluck(i,force);
    ask();
  };
  const nearest=(x,y)=>{
    let best=0,d=1e9;
    S.forEach((q,i)=>{let k=1;while(k<SEG&&q.y[k]<y)k++;const e=Math.abs(q.x[k]-x);if(e<d){d=e;best=i}});
    return best;
  };
  const where=e=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,Math.max(e.clientY-r.top,H*.8)]};
  let down=null;
  zone.addEventListener('pointermove',e=>{
    if(e.pointerType==='touch'&&!down)return;
    const [x,y]=where(e),i=nearest(x,y);
    // Every strand the hand passed over rings, harder for a quicker hand.
    if(last!==null&&last!==i){
      const force=Math.min(9,2.2+Math.abs(i-last)*.8),dir=i>last?1:-1;
      for(let k=last+dir;k!==i+dir;k+=dir)pluck(k,force);
    }
    last=i;point(i);
  });
  zone.addEventListener('pointerdown',e=>{
    if(e.button)return;
    const [x,y]=where(e),i=nearest(x,y);
    down={x:e.clientX,y:e.clientY};last=i;point(i,5);
  });
  addEventListener('pointerup',e=>{
    if(!down)return;
    const tap=Math.hypot(e.clientX-down.x,e.clientY-down.y)<9,on=e.target instanceof Node&&zone.contains(e.target);
    down=null;
    if(tap&&on&&at>=0)choose(at);
  });
  addEventListener('pointercancel',()=>{down=null});
  zone.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch'){last=null;point(-1)}});
  // By keyboard it is one control: the arrows go from strand to strand, Enter opens the one it is on.
  range.addEventListener('input',()=>point(+range.value,5));
  range.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();choose(+range.value)}});
  range.addEventListener('focus',()=>zone.classList.add('hp-key'));
  range.addEventListener('blur',()=>{zone.classList.remove('hp-key');point(-1)});
  let onOpen=()=>{};
  const choose=i=>{
    pluck(i,8);set(i);onOpen(i);
    // The page's counter reads this press off the strands as one (analytics.js, data-demo-track).
  };
  const set=i=>{open=i;if(at<0)label(i);range.value=i;range.setAttribute('aria-valuetext',THREADS[i].name+'. '+THREADS[i].said);ask()};
  // As far down as the page has been read. The first of them already hang out of the field.
  const read=()=>{
    if(grown>=1)return;
    const vh=innerHeight,top=win.getBoundingClientRect().top;
    const p=still.matches||vh>=root.scrollHeight-4?1:Math.max(.34,Math.min(1,(vh*1.1-top)/(vh*.36)));
    if(p<=grown)return;
    grown=p;
    if(p===1){
      zone.classList.add('hp-on');
      // Strung: they ring once from one end to the other, and it comes to rest on the one that is open.
      if(!still.matches&&!settled)S.forEach((q,i)=>{q.amp=(i%2?-1:1)*5;q.since=performance.now()+i*5});
      settled=true;
    }
    ask();
  };
  // These know something that has just changed: each lights and rings, one after another from where it was said.
  const ring=(list,moved)=>{const now=performance.now();list.forEach((i,k)=>{S[i].lit=now+(moved?3200:2200);if(!still.matches&&!tired){S[i].amp=(k%2?-1:1)*(moved?9:6);S[i].since=now+k*28}});label(at<0?open:at);ask()};
  const redo=()=>{layout();if(open>=0)label(at<0?open:at);draw(performance.now());read()};
  layout();read();
  addEventListener('scroll',read,{passive:true});
  if('ResizeObserver' in window)new ResizeObserver(redo).observe(sec);else addEventListener('resize',redo,{passive:true});
  new MutationObserver(()=>{paint();ask()}).observe(root,{attributes:true,attributeFilter:['data-theme']});
  dark.addEventListener('change',()=>{paint();ask()});
  addEventListener('beforeprint',()=>{grown=1;zone.classList.add('hp-on');draw(performance.now())});
  return {set,label,ring,MARK,on:f=>{onOpen=f}};
})();

// app.js
// The window under the strands: the Booking app, in Pill. Every one of its 104 threads opens (threads.data.js), six of them in full.
// They are one mind, and the window is honest about it: there is one release day, kept once (day), and every thread, the Wiki and the
// Deliverables read it from there. Move it, in the thread that asks or in Inbox, and the strands that knew the old day ring as they
// change, the threads in the list say the new one, and the day is underlined wherever it is written.
if(Harp){
  const win=$('.ap-win'),main=$('#ap-main'),title=$('#ap-title'),by=$('#ap-by'),body=$('#ap-body'),form=$('#ap-ask'),q=$('#ap-q');
  const doc=$('#ap-doc'),paper=$('#ap-paper'),docT=$('#ap-doc-t'),docR=$('#ap-doc-r'),count=$('#ap-n'),live=$('#ap-live'),list=$('#ap-list');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)'),narrow=matchMedia('(max-width:760px)');
  const RAW=THREADS.map(t=>t.said),KNOWS=RAW.map((s,i)=>/Thursday/.test(s)?i:-1).filter(i=>i>=0);
  let day='Thursday',shipped=false,moved=false,sent=false,at=THREADS.findIndex(t=>t.name==='Release 4.2'),pane='thread',file='email',asked=0,timer=0;
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const say=s=>s.replace(/Thursday/g,day);
  // Words with the day in them: the day is its own element, so it can be underlined once it has been moved.
  const put=(n,text)=>{text.split('Thursday').forEach((s,i)=>{if(i)n.append(el('span','ap-day',day));if(s)n.append(s)});return n};
  const line=(who,text)=>{const p=el('p',who==='You'?'ap-me':'ap-it');p.append(el('span','vh',who+': '));return put(p,text)};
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
    'Release 4.2':[['You','Get 4.2 ready, and everything that ships with it.'],['act','Asked Launch email, App Store page and Help center where they are'],['Pill','Built, tested, and read by a second AI. The launch email, both stores and the home page are waiting for it, so it all goes out together.'],['file','email'],['ask']],
    'Launch email':[['You','Write the email for 4.2. Short, and no jargon.'],['act','Read Offline mode, Brand guide and Spring pricing'],['Pill','Here it is. It says “without a connection”, as your brand guide asks, and it has the new price.'],['file','email'],['Pill','It goes at 9:05 on Thursday, once 4.2 is live. Not before.']],
    'Spring pricing':[['You','Should we go from $9 to $12?'],['act','Read Pricing survey, Prices elsewhere and Why people leave'],['Pill','Yes. At $12 a month you lose 3 people in every 100 and earn 29% more. At $15 you lose too many. The working is in the sheet.'],['file','sheet'],['Pill','The pricing page, both stores and the May forecast already use it.']],
    'App Store page':[['You','Are the new pictures in?'],['act','Took six screens from Beta build'],['Pill','In, for both stores. They appear on Thursday with 4.2, so nobody sees a screen that is not there yet.']],
    'Support replies':[['You','What are people asking about today?'],['act','Read 31 messages'],['Pill','23 asked for offline mode. I told each of them it arrives on Thursday.'],['Pill','One wanted a refund. It was within the rules, so it is done.']],
    'Investor update':[['You','Draft this month’s update for investors.'],['act','Read Spring pricing, May forecast and Release 4.2'],['Pill','Four slides. The forecast uses the $12 price, and the release is on slide 2, on Thursday.'],['file','deck']],
  };
  // What any thread can be asked. The first answer is the one thing they all know, as it stands now.
  const ASK=[
    ['When does 4.2 ship?',()=>shipped?`On ${day} at 9:00. You said yes to it.`:`On ${day} at 9:00, if you say yes.`],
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
      else if(k==='ask')out.push(asks());
      else out.push(line(k,v));
    }else out.push(line('You','Where are we with this?'),line('Pill',RAW[i]));
    body.replaceChildren(...out);
    ask();enter();Harp.set(i);
    if(full&&full.some(x=>x[0]==='ask'))body.scrollTop=body.scrollHeight;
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
  // ---------- The ask, in the thread it comes from
  const button=(text,cls,track,f)=>{const b=el('button',cls,text);b.type='button';if(track)b.dataset.demoTrack=track;b.onclick=f;return b};
  const other=()=>day==='Thursday'?'Monday':'Thursday';
  // Ship it, or ship it on another day. Once it is answered it can still be changed: that is the point of it.
  const answers=()=>shipped
    ?[button('Make it '+other(),'ap-b','app:move',()=>decide(other()))]
    :[button('Ship '+day,'ap-b ap-yes','app:yes',()=>decide(day)),button('Make it '+other(),'ap-b','app:move',()=>decide(other()))];
  const KNOW=`${KNOWS.length} threads were waiting for the day. All of them know.`;
  const asks=()=>{
    const c=el('div','ap-q'),row=el('div','ap-row');
    row.append(...answers());
    if(shipped)row.append(button('See the Wiki','ap-b','app:wiki',()=>wiki(true)));
    c.append(put(el('h4'),shipped?'4.2 ships on Thursday at 9:00':'Ship 4.2 on Thursday at 9:00?'),el('p','',shipped?KNOW:'Shipping is your call. This is in your Inbox too.'),row);
    return c;
  };
  // ---------- Inbox: two lists, what is yours to decide and what is finished. A row is who it is from, what it says, what to do.
  const entry=(ai,head,text,...acts)=>{
    const r=el('li','ap-r'),i=el('img','mono'),w=el('div');
    i.src='/assets/'+Harp.MARK[ai][0]+'.svg';i.alt=Harp.MARK[ai][1];i.width=i.height=18;
    w.append(put(el('h4'),head),put(el('p'),text));r.append(i,w);
    if(acts.length){const row=el('div','ap-row');row.append(...acts);r.append(row)}
    return r;
  };
  const group=(name,cls,...rows)=>{const g=el('div','ap-g '+cls),u=el('ul');u.append(...rows);g.append(el('h5','',name),u);return g};
  function inbox(pressed){
    clearTimeout(timer);
    pane='inbox';title.textContent='Inbox';by.hidden=true;form.hidden=true;
    body.replaceChildren(
      group('Asks','ap-asks',
        shipped?entry('c','4.2 ships on Thursday at 9:00',KNOW,...answers())
          :entry('c','Ship 4.2 on Thursday at 9:00?','The email, both stores and the home page go out with it.',...answers()),
        sent?entry('m','The launch email is approved','It goes to 8,200 people at 9:05 on Thursday.')
          :entry('m','Send the launch email to 8,200 people?','It goes five minutes after 4.2. Change any word of it first.',
            button('Approve','ap-b ap-go','',()=>{sent=true;tally();inbox(true)}),button('Open it','ap-b','app:file',()=>show('email',true)))),
      group('Notices','ap-notes',
        entry('c','Investor update is ready','Four slides, with the $12 price.',button('Open it','ap-b','app:file',()=>show('deck',true))),
        entry('g','The help center is up to date','Nine pages now cover offline mode.')));
    enter();mark(pressed);
  }
  const tally=()=>{const n=(shipped?0:1)+(sent?0:1);count.textContent=n;count.hidden=!n};
  // The threads in the list that know the day say it, once it has been settled.
  const tags=()=>{
    let k=0;
    for(const b of $$('button',list)){
      const i=THREADS.findIndex(t=>t.name===b.dataset.thread);
      $('.ap-tag',b)?.remove();
      if(shipped&&KNOWS.includes(i)){const t=el('b','ap-tag ap-new',day);t.style.animationDelay=(k++*70)+'ms';b.append(t)}
    }
  };
  // One decision. What was kept once is changed once, and everything that reads it follows.
  function decide(d){
    const change=d!==day,here=pane;
    day=d;shipped=true;moved=moved||change;
    win.toggleAttribute('data-moved',moved);
    THREADS.forEach((t,i)=>{t.said=say(RAW[i])});
    tally();tags();
    // It is answered where it was asked: in the thread, or in Inbox.
    if(here==='thread'){const c=asks();c.classList.add('ap-new');$('.ap-q',body)?.replaceWith(c);down()}else inbox();
    $('.ap-b',body)?.focus({preventScroll:true});
    show(file);
    // The strand that is named is one that has just changed.
    Harp.set(THREADS.findIndex(t=>t.name==='Launch email'));
    Harp.ring(KNOWS,change);
    live.textContent=`4.2 ships on ${day} at 9:00. ${KNOWS.length} threads know.`;
  }
  // ---------- Wiki
  function wiki(pressed){
    clearTimeout(timer);
    pane='wiki';title.textContent='Wiki';by.hidden=true;form.hidden=true;
    const d=el('div','ap-wiki'),dl=el('dl');
    for(const [k,v] of [['Ships','Thursday at 9:00'+(shipped?'':', if you say yes')],['What is new','Offline mode'],['Price','$12 a month, from $9'],['We say','“without a connection”'],['We never say','“offline-first”'],['Goes out together','The app, both stores, the email, the home page']]){
      const r=el('div');r.append(el('dt','',k),put(el('dd'),v));dl.append(r);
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
      return [el('h4','','Bookings that work on a plane.'),put(el('p'),'From Thursday, you can book, change and cancel a table without a connection.'),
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
      const one=(a,b)=>{const s=el('div','ap-slide');s.append(put(el('b'),a),el('span','',b));return s};
      return [one('May in four slides','Booking app'),one('4.2 ships on Thursday','Bookings that work without a connection'),one('$12 a month','29% more, for 3 people in every 100')];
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
  // The page is written with the ask open: its two answers are the ones drawn above. A window too short for the thread shows its end, as a chat does.
  $('.ap-q',body)?.replaceWith(asks());
  body.scrollTop=body.scrollHeight;
  Harp.on(i=>thread(i,true));
  Harp.set(at);
}

}catch(e){setTimeout(()=>{throw e})}
})();
(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// film.js
// The film. "See it in action" is a link to the file; here it opens the film in the page instead, in a <dialog>:
// the browser keeps the focus inside it, closes it on Escape and gives the focus back to the link afterwards.
// The player is one <video> that stays in the page, never rebuilt and never emptied, so a phone's WebKit keeps the same element
// and what it has already loaded. The press opens the room and asks the film to play, with its sound, in the same moment.
// If the film will not start, or is slow to, a quiet line under it says so and offers another try and the file itself.
{
  const link=$('[data-film]'),room=$('#film'),video=room&&$('#film-video',room);
  if(link&&room&&video&&typeof room.showModal==='function'){
    const root=document.documentElement,press=$('.film-go',room);
    const help=$('[data-film-fallback]',room),status=$('[data-film-status]',room),retry=$('[data-film-retry]',room),direct=$('[data-film-direct]',room);
    // The second the film's own Download button is drawn, and stays until the end.
    const DRAWN=66.4;
    // How long the film may take to start before the line under it offers the file itself. It goes on loading meanwhile.
    const SLOW=10000;
    const still=matchMedia('(prefers-reduced-motion: reduce)');
    // attempt: each opening and each retry is a new attempt; an answer from an older one (a play() that settles late) is ignored.
    let at=0,leaving=false,go=null,attempt=0,slow=0,shown='',saying=0;
    for(const e of ['timeupdate','seeked','ended','emptied'])video.addEventListener(e,()=>{press.hidden=!(video.currentTime>=DRAWN)});
    // After a retry the film is loaded again from its start: it goes back to where it was left.
    video.addEventListener('loadedmetadata',()=>{if(at>0&&at<video.duration-1)video.currentTime=at});

    // The line under the film. 'tap': the browser wants a press on the player itself. 'slow': still loading. 'fail': it will not play.
    const say=(kind,words)=>{
      shown=kind;
      retry.hidden=kind!=='fail';direct.hidden=kind==='tap';help.hidden=false;
      // The words go in a moment after the line is shown (VoiceOver misses a live region that fills as it appears),
      // so a screen reader hears them as news.
      clearTimeout(saying);status.textContent='';
      saying=setTimeout(()=>{if(shown===kind)status.textContent=words},150);
    };
    // Takes the line away, or only when it says one of `kinds`.
    const quiet=(...kinds)=>{
      if(kinds.length&&!kinds.includes(shown))return;
      clearTimeout(saying);shown='';help.hidden=true;retry.hidden=true;status.textContent='';
    };
    const fail=()=>{clearTimeout(slow);say('fail','Could not play the film. Try again or open it directly.')};
    const watch=id=>{
      clearTimeout(slow);
      slow=setTimeout(()=>{if(id===attempt&&room.open&&!video.error&&video.readyState<3&&!shown)say('slow','Still loading.')},SLOW);
    };
    // Asked for inside the press itself (no frame or timer before it), so it may start with sound.
    const start=()=>{
      const id=attempt;
      let playing;
      try{playing=video.play()}catch(err){fail();return}
      watch(id);
      if(playing)playing.catch(err=>{
        if(id!==attempt||!room.open)return;
        const name=err&&err.name;
        // The browser still says no to sound: the player's own Play button is there, and the press on it is allowed.
        if(name==='NotAllowedError'){if(video.paused){clearTimeout(slow);say('tap','Tap Play on the video to start.')}}
        // Cut short by a pause or a new load: what comes next answers for itself.
        else if(name!=='AbortError')fail();
      });
    };
    video.addEventListener('playing',()=>{clearTimeout(slow);quiet()});
    video.addEventListener('canplay',()=>{clearTimeout(slow);quiet('slow')});
    video.addEventListener('play',()=>{if(!room.open)return;quiet('tap');if(video.readyState<3)watch(attempt)});
    video.addEventListener('error',()=>{if(room.open&&video.error)fail()});
    // Try again: from where the film stopped, with the focus on the player (the button hides itself, and the room's keys stay live).
    retry.addEventListener('click',()=>{if(video.currentTime>0)at=video.currentTime;attempt++;video.focus({preventScroll:true});quiet();video.load();start()});

    // The poster is fetched as soon as the link is pointed at (or, at the latest, as it is pressed), so the room opens on a picture.
    let warmed=false;
    const warm=()=>{if(warmed)return;warmed=true;const p=video.dataset.poster;if(p)video.poster=p};
    for(const e of ['pointerenter','focus','touchstart'])link.addEventListener(e,warm,{passive:true});

    // True when the room is open. False when the browser would not open it: the link then keeps its own meaning, the file itself.
    const open=()=>{
      if(room.open)return true;
      warm();
      try{room.showModal()}catch(err){return false}
      attempt++;press.hidden=!(video.currentTime>=DRAWN);leaving=false;go=null;quiet();
      // The room a scrollbar took is kept while the page is held still, so the page under the film does not shift.
      const bar=innerWidth-root.clientWidth;
      root.classList.add('film-open');
      if(bar>0)document.body.style.paddingRight=bar+'px';
      requestAnimationFrame(()=>requestAnimationFrame(()=>room.classList.add('in')));
      // Only a player that has failed is loaded again; one that was left part way plays on from there.
      if(video.error)video.load();
      start();
      return true;
    };
    const shut=()=>{
      if(leaving||!room.open)return;
      leaving=true;clearTimeout(slow);
      video.pause();
      if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
      room.classList.remove('in');
      if(still.matches)room.close();else setTimeout(()=>{if(leaving)room.close()},250);
    };
    // However the room is left, the film stops and the page takes its scroll back. The player keeps its film and its place,
    // except after the end or on the way to the download, when the next opening starts from the beginning.
    room.addEventListener('close',()=>{
      attempt++;clearTimeout(slow);clearTimeout(saying);quiet();
      leaving=false;root.classList.remove('film-open');document.body.style.paddingRight='';room.classList.remove('in');press.hidden=true;
      video.pause();
      at=video.ended||go?0:video.currentTime;
      if(!at&&video.currentTime)video.currentTime=0;
      // Leaving for the download: the browser has just put the focus back on the link in the hero, so the download takes it after that.
      const to=go&&document.getElementById(go);go=null;
      // The first control that is drawn takes it: the download for this machine (the filled one, which dl.js moves to Linux there),
      // then any link.
      if(to)requestAnimationFrame(()=>{
        const first=[...to.querySelectorAll('.os.dose'),...to.querySelectorAll('a,button')].find(el=>el.offsetParent!==null);
        if(first)first.focus({preventScroll:true});
      });
    });
    link.addEventListener('click',e=>{
      // A press that asks for a new tab or a download keeps the link's own meaning.
      if(e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
      if(open())e.preventDefault();
    });
    room.addEventListener('cancel',e=>{e.preventDefault();shut()});
    // Only a press that starts on the room around the picture leaves it: one that starts on the picture and is let go outside it does not.
    let downOnBackdrop=false;
    room.addEventListener('pointerdown',e=>{downOnBackdrop=e.target===room});
    room.addEventListener('click',e=>{
      const t=e.target;
      if((t===room&&downOnBackdrop)||t.closest('[data-film-x]')){shut();return}
      const next=t.closest('[data-film-go]');
      if(next){
        e.preventDefault();go=next.getAttribute('href').slice(1);
        // The page is taken to the download while the room still hides it, so the room opens onto it: a cut, not a journey down the page.
        const to=document.getElementById(go);
        if(to)to.scrollIntoView({behavior:'instant'});
        shut();
      }
    });
    // A player's usual keys, wherever the focus is in the room: K or Space to play and pause, the arrows to move five seconds, M for the sound, F for the whole screen.
    // The player keeps the keys it answers itself (Space and the arrows, when the focus is on it), and a button keeps Space and Enter.
    // It has no key of its own for the sound or the whole screen, so M and F are answered here even while the focus is on it.
    room.addEventListener('keydown',e=>{
      if(e.metaKey||e.ctrlKey||e.altKey)return;
      const k=e.key.toLowerCase(),own=e.target===video,onButton=e.target.closest('a,button');
      if((k===' '||k==='enter')&&onButton)return;
      if(k==='k'||(k===' '&&!own)){e.preventDefault();if(video.paused)video.play().catch(()=>{});else video.pause()}
      else if((k==='arrowright'||k==='arrowleft')&&!own){e.preventDefault();video.currentTime=Math.max(0,Math.min(video.duration||0,video.currentTime+(k==='arrowright'?5:-5)))}
      else if(k==='m'){e.preventDefault();video.muted=!video.muted}
      else if(k==='f'&&video.requestFullscreen){e.preventDefault();if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});else video.requestFullscreen().catch(()=>{})}
    });
  }
}

}catch(e){setTimeout(()=>{throw e})}
})();
(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// field.js
// The hero's field, live. The still pictures (mind-*.webp, tiny-*.webp) are one frame of this: the same strands, drawn here
// every frame so they flow round the capsule, pass in front of it and behind it, and lean a little toward the pointer.
// Every strand is worked out on the graphics card from a fixed list of numbers, so the still and the live picture agree.
// It does not start with reduced motion, with Save-Data or without WebGL, and it steps down, then goes back to the still,
// if frames run slow. Nothing is stored and nothing is fetched.

// What both programs share: the family of curves, the tilted view of it, and how a strand is lit.
// A strand is one closed curve wound twice round the tube of a ring: a runs along it, b says which strand it is.
const FIELD_VS=`
precision highp float;
attribute vec4 aA,aB,aC;
uniform float uT;
uniform vec4 uCam,uView,uCap,uTone;
uniform vec2 uFocus;
uniform vec3 uGain;
uniform vec3 uPal[4],uThr,uHot;
const float TAU=6.28318530718;
varying vec4 vCol;
varying float vD;
vec3 ring(float a,float b,float s,float g,float ph,float sd){
  float p=a+.17*sin(3.*a+2.*b)+.11*cos(2.*a-3.*b),w=2.*p+3.*b;
  float r=222.*g+s*(66.*cos(w)+23.*sin(3.*p-b)+18.*sin(p+2.*b))+(sd-.5)*16.;
  float z=s*(102.*sin(w)+25.*cos(3.*p-b))+(fract(sd*7.31)-.5)*20.;
  float th=p+.42*sin(b)+ph;
  return vec3(r*cos(th),r*sin(th),z);
}
vec3 view(vec3 P){
  float d=P.y*uView.y+P.z*uView.x;
  return vec3(P.x*uView.z+d*uView.w,P.y*uView.x-P.z*uView.y,d*uView.z-P.x*uView.w);
}
vec2 place(vec3 v){return vec2(440.+v.x*.9+v.y*.59,400.+v.y*.9-v.x*.59);}
float pocket(vec2 s){
  vec2 pa=s-vec2(400.6,451.8)-uCap.xy,ba=vec2(79.9,-108.4);
  return length(pa-ba*clamp(dot(pa,ba)/dot(ba,ba),0.,1.))-63.;
}
// How near the eye a point is (0 far, 1 near), and how much of the crest of light is on it. The crest goes round the ring,
// so every strand it meets brightens with the others.
vec2 lit(float d,float ang,float own){
  float da=mod(ang-uCap.z+3.14159265,TAU)-3.14159265;
  return vec2(clamp(d/170.,-1.,1.)*.5+.5,exp(-da*da*2.6)*(1.-own));
}
vec4 shade(float hue,vec3 thr,vec2 L,float d,vec2 s,float a,float own){
  vec3 c=hue<thr.x?uPal[0]:hue<thr.y?uPal[1]:hue<thr.z?uPal[2]:uPal[3];
  c=mix(c*mix(uTone.x,1.,L.x),uHot,L.y*uTone.z);
  a*=mix(uTone.y,1.,L.x)*(1.+L.y*uTone.w);
  a*=uGain.x*mix(mix(mix(.22,.06,smoothstep(24.,-30.,d)),1.,smoothstep(-6.,50.,pocket(s))),1.,own);
  vec2 q=abs(vec2(s.x/440.-1.,1.-s.y/400.));
  return vec4(c,min(a*(1.-smoothstep(.86,.99,max(q.x,q.y))),1.));
}`;
// A strand as a ribbon: two edges pushed apart on the screen, a touch wider than the line so its edge can be soft.
// The few strands wound round the capsule itself (aA.w is 1) follow the capsule's own coils, lift off it and fade into the ring.
const FIELD_RIBBON=FIELD_VS+`
varying vec3 vLine;
void at(float u,out vec2 s,out float d,out float ang){
  if(aA.w<.5){
    vec3 P=ring(TAU*u,TAU*(aA.x+uT*.0075*aC.y),aB.x,aB.y,aC.z,aC.w);
    vec3 v=view(P);
    s=place(v);d=v.z;ang=atan(P.y,P.x);
  }else{
    float ph=TAU*(aA.x+aB.x*u)+uT*.12,rho=63.*(1.05+aB.y*pow(u,1.7))*(1.+.1*sin(2.*ph+aC.w*TAU)),l=aC.y+aC.z*u;
    s=vec2(440.5,397.6)+uCap.xy+vec2(.593,-.804)*(l*.968-rho*sin(ph)*.25)+vec2(.804,.593)*rho*cos(ph);
    d=l*.25+rho*sin(ph)*.968;ang=0.;
  }
}
void main(){
  float u=aA.y,k=uCam.z,d,d1,ang,ang1;
  vec2 s,s1;
  at(u,s,d,ang);at(u+.005,s1,d1,ang1);
  vec2 t=s1-s;t/=max(length(t),1e-5);
  float own=step(.5,aA.w);
  vec2 L=lit(d,ang,own);
  float blur=max(0.,abs(d-uFocus.x)-50.)*uFocus.y*k*(1.-own);
  float w=aB.z*k*uGain.y*mix(.78,1.25,L.x)*(1.+.3*L.y),wp=max(w,uCam.w),hw=.5*wp+blur+1.;
  float a=aB.w*(w/wp)*wp/(wp+1.6*blur);
  a*=mix(1.,smoothstep(0.,.05,u)*(1.-smoothstep(.45,1.,u)),own);
  vCol=shade(aC.x,uThr,L,d,s,a,own);
  vLine=vec3(aA.z*hw,.5*wp,blur);
  vD=d;
  vec2 p=s+vec2(-t.y,t.x)*aA.z*hw/k;
  gl_Position=vec4(p.x/440.-1.,1.-p.y/400.,0.,1.);
}`;
// Dust, beads and glints (aA.z is 0, 1 or 2): each rides a strand, a little off it. Out of focus a point grows and fades.
// A point is never drawn over the capsule: in front of it, a bead would read as a mark on it.
const FIELD_POINT=FIELD_VS+`
varying vec3 vP;
void main(){
  float kind=aA.z,k=uCam.z;
  vec3 P=ring(TAU*(aA.y+uT*aC.x),TAU*(aA.x+uT*.0075),aB.x,aB.y,0.,aC.z);
  P+=(vec3(aC.z,aC.w,fract(aC.z*57.3+aC.w*13.7))-.5)*(kind<.5?30.:kind<1.5?6.:80.);
  vec3 v=view(P);
  vec2 s=place(v),L=lit(v.z,atan(P.y,P.x),0.);
  float size=aA.w*k*mix(.8,1.2,L.x),a=aB.z,ps;
  float blur=max(0.,abs(v.z-uFocus.x)-40.)*uFocus.y*k*(1.-.7*uGain.z);
  if(kind<.5){
    ps=max(size+3.*blur,1.2);
    a*=pow(size/ps,1.5);
    vP=vec3(0.,clamp(2.5/ps+3.*blur/max(ps,1.),0.,1.),0.);
  }else if(kind<1.5){
    size*=1.+.35*L.y;
    ps=size*2.4+6.*blur;
    a*=pow(size*2.4/ps,1.2);
    vP=vec3(1.,size/ps,clamp(.2+3.*blur/size,0.,1.));
  }else{
    ps=size;
    a*=.35+.65*(.5+.5*sin(uT*(.5+aC.y*1.1)+aC.y*40.));
    vP=vec3(2.,0.,0.);
  }
  vCol=shade(kind>1.5&&uGain.z>.5?.1:aB.w,vec3(.25,.5,.75),L,v.z,s,a,0.);
  vD=v.z;
  gl_Position=vec4(s.x/440.-1.,1.-s.y/400.,0.,1.);
  gl_PointSize=min(ps+1.,62.);
}`;
// The capsule is a picture under this canvas. What is behind it is left out where the picture is, and what is in front is drawn
// over it: that is all that puts the capsule inside the field. uRes.y picks what to keep: 0 the live picture,
// 1 every strand (the still, which lies behind the capsule), 2 only what passes in front of the capsule.
const FIELD_FS=`
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uMask;
uniform vec4 uBox,uTurn;
uniform vec3 uRes;
varying vec4 vCol;
varying float vD;
float keep(float front){
  vec2 q=vec2(gl_FragCoord.x,uRes.x-gl_FragCoord.y)-uBox.xy-.5*uBox.zw-uTurn.xy;
  vec2 uv=vec2(q.x*uTurn.z+q.y*uTurn.w,q.y*uTurn.z-q.x*uTurn.w)/uBox.zw+.5;
  float m=uv.x>0.&&uv.x<1.&&uv.y>0.&&uv.y<1.?texture2D(uMask,uv).a:0.;
  return uRes.y<.5?mix(1.-m,1.,front):uRes.y<1.5?1.:front*m;
}`;
const FIELD_RIBBON_FS=FIELD_FS+`
varying vec3 vLine;
void main(){
  float a=vCol.a*(1.-smoothstep(vLine.y-.5-vLine.z,vLine.y+.5+vLine.z,abs(vLine.x)))*keep(smoothstep(-.8,.8,vD));
  gl_FragColor=vec4(vCol.rgb*a,a);
}`;
// A glint is a four-pointed star; a bead is a disc with a glow round it (uRes.z, none on the light theme); dust is a soft dot.
const FIELD_POINT_FS=FIELD_FS+`
varying vec3 vP;
void main(){
  vec2 p=gl_PointCoord*2.-1.,q=abs(p);
  float r=length(p),a;
  if(vP.x>1.5)a=min(1.,exp(-r*r*22.)+.9*(exp(-q.y*11.)*pow(max(0.,1.-q.x),2.)+exp(-q.x*11.)*pow(max(0.,1.-q.y),2.)));
  else if(vP.x>.5)a=min(1.,1.-smoothstep(vP.y*(1.-vP.z),vP.y*(1.+vP.z)+.03,r)+uRes.z*pow(max(0.,1.-r),2.2));
  else a=1.-smoothstep(1.-vP.y,1.,r);
  a*=vCol.a*keep(0.);
  gl_FragColor=vec4(vCol.rgb*a,a);
}`;

// The two looks. Entry 0 of a palette is Signal and entry 3 the neutral (paper on dark, ink on light): points name theirs by number.
// tone: how much colour and strength a far strand keeps, how far the crest turns a strand to the hot colour, how much stronger it makes it.
// gain: the strength and the width of every strand, and whether points are drawn plain. Ink on paper carries further than light on dark,
// so the light look is drawn lighter, its beads keep sharp and its glints are all Signal.
const FIELD_LOOK={
  dark:{pal:[1,.251,.098, 1,.4,.2, 1,.72,.58, .957,.957,.945],thr:[.46,.7,.84],hot:[1,.68,.5],tone:[.7,.55,.5,.8],gain:[1,1,0],glow:.3},
  light:{pal:[1,.251,.098, .769,.169,.031, .353,.361,.329, .071,.075,.067],thr:[.42,.5,.62],hot:[1,.251,.098],tone:[1,.3,.5,.3],gain:[.82,.94,1],glow:0},
};

// The numbers every strand and point is drawn from. The same seed gives the same field, so the still stays true to it.
// Twelve numbers a corner: aA, aB, aC as the shaders read them.
function fieldData(){
  let seed=20261220;
  const R=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
  const N=168,PER=2*(N+1)+2,WOUND=4,STRANDS=300;
  const rib=new Float32Array((WOUND+STRANDS)*PER*12);
  let o=0;
  const corner=(a0,u,side,a3,B,C)=>{rib[o++]=a0;rib[o++]=u;rib[o++]=side;rib[o++]=a3;for(const x of B)rib[o++]=x;for(const x of C)rib[o++]=x};
  // One ribbon: its two edges step by step, joined to the next ribbon by a repeated corner at each end.
  const ribbon=(a0,a3,B,C)=>{
    corner(a0,0,-1,a3,B,C);
    for(let k=0;k<=N;k++){corner(a0,k/N,-1,a3,B,C);corner(a0,k/N,1,a3,B,C)}
    corner(a0,1,1,a3,B,C);
  };
  // Round the capsule: where it starts, its turns, how far it opens out; width, strength; colour, where along the capsule, its pitch.
  // One that crosses the red half is the neutral and one that crosses the pale half is Signal, so each shows against what it crosses.
  for(let i=0;i<WOUND;i++){const l=-58+116*(i+R())/WOUND;ribbon((i+R())/WOUND,1,[1.1+1.1*R(),1.1+1.6*R(),1.1+.6*R(),.7+.3*R()],[l>0?.95:.1,l,(R()-.5)*60,R()])}
  for(let i=0;i<STRANDS;i++){
    const pick=R();
    let s,g,w,al;
    if(pick<.68){s=.62+.6*R();g=.94+.12*R();w=.9+1*R();al=.3+.7*R()**1.5}       // the body of the ring
    else if(pick<.84){s=.15+.5*R();g=.9+.2*R();w=.8+.7*R();al=.25+.45*R()}     // inside its tube
    else{s=1.3+.65*R();g=.96+.1*R();w=.55+.45*R();al=.14+.28*R()}              // wide loops beyond it
    if(R()<.07){w*=1.6;al=Math.min(1,al+.3)}                                    // a few heavier strands
    ribbon(R(),0,[s,g,w,al],[R(),.65+.7*R(),(R()-.5)*.12,R()]);
  }
  const GLINTS=22,BEADS=140,DUST=9000,pts=new Float32Array((GLINTS+BEADS+DUST)*12);
  o=0;
  const point=(...v)=>{for(const x of v)pts[o++]=x};
  // Which strand, where along it, kind, size; tube, ring, strength, colour; speed along the strand, twinkle, two numbers for its offset.
  for(let i=0;i<GLINTS;i++)point(R(),R(),2,22+22*R(), .5+1.5*R(),.85+.4*R(),.7+.3*R(),R()<.42?.1:.9, .002+.004*R(),R(),R(),R());
  for(let i=0;i<BEADS;i++)point(R(),R(),1,2.6+3.4*R()**2, .7+.55*R(),.95+.1*R(),.8+.2*R(),R()<.4?.1:.9, .02+.03*R(),R(),R(),R());
  for(let i=0;i<DUST;i++){const c=R();point(R(),R(),0,.9+1.5*R()**2, .15+1.4*R(),.9+.2*R(),.3+.6*R(),c<.3?.1:c<.55?.6:.9, .006+.012*R(),R(),R(),R())}
  return {rib,pts,per:PER,wound:WOUND,strands:STRANDS,keepPts:GLINTS+BEADS,dust:DUST};
}

// The renderer for one canvas, with the capsule's picture as its mask. Null where WebGL is missing or the browser says it would be slow.
function makeField(canvas,core){
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false,stencil:false,powerPreference:'low-power',failIfMajorPerformanceCaveat:true});
  if(!gl)return null;
  // A shader the browser will not take leaves no context behind: it is given back before the error goes on.
  try{return fieldOn(gl,canvas,core)}
  catch(e){const x=gl.getExtension('WEBGL_lose_context');if(x)x.loseContext();throw e}
}
function fieldOn(gl,canvas,core){
  const program=(vs,fs)=>{
    const p=gl.createProgram();
    for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
      const s=gl.createShader(type);
      gl.shaderSource(s,src);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('field shader: '+gl.getShaderInfoLog(s));
      gl.attachShader(p,s);
    }
    ['aA','aB','aC'].forEach((n,i)=>gl.bindAttribLocation(p,i,n));
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('field program: '+gl.getProgramInfoLog(p));
    const u={};
    for(const n of ['uT','uCam','uView','uCap','uTone','uFocus','uGain','uPal','uThr','uHot','uMask','uBox','uTurn','uRes'])u[n]=gl.getUniformLocation(p,n);
    return {p,u};
  };
  const data=fieldData();
  const ribbons=program(FIELD_RIBBON,FIELD_RIBBON_FS),points=program(FIELD_POINT,FIELD_POINT_FS);
  const buffer=d=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,d,gl.STATIC_DRAW);return b};
  const ribBuf=buffer(data.rib),ptBuf=buffer(data.pts);
  data.rib=data.pts=null;
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,core);
  for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0,0,0,0);
  for(let i=0;i<3;i++)gl.enableVertexAttribArray(i);
  let box=[0,0,1,1];
  return {
    gl,
    // The canvas in device pixels, and where the capsule's picture lies in it (left, top, width, height).
    size(w,h,b){canvas.width=w;canvas.height=h;box=b;gl.viewport(0,0,w,h)},
    // s: seconds since the still, the view's tilt and yaw, the theme, the capsule's shift in units and its turn,
    // what to keep (see the fragment shader), and how much of the field to draw when frames run slow.
    draw(s){
      const look=FIELD_LOOK[s.light?'light':'dark'],k=canvas.width/880,part=s.part||1;
      gl.clear(gl.COLOR_BUFFER_BIT);
      for(const [pr,buf] of [[ribbons,ribBuf],[points,ptBuf]]){
        const u=pr.u;
        gl.useProgram(pr.p);
        gl.bindBuffer(gl.ARRAY_BUFFER,buf);
        for(let i=0;i<3;i++)gl.vertexAttribPointer(i,4,gl.FLOAT,false,48,16*i);
        gl.uniform1f(u.uT,s.t);
        gl.uniform4f(u.uCam,0,0,k,1);
        gl.uniform4f(u.uView,Math.cos(s.tilt),Math.sin(s.tilt),Math.cos(s.yaw),Math.sin(s.yaw));
        gl.uniform4f(u.uCap,s.cap[0],s.cap[1],4.5+s.t*.62,0);
        gl.uniform4fv(u.uTone,look.tone);
        gl.uniform2f(u.uFocus,30,.014);
        gl.uniform3fv(u.uGain,look.gain);
        gl.uniform3fv(u.uPal,look.pal);
        gl.uniform3fv(u.uThr,look.thr);
        gl.uniform3fv(u.uHot,look.hot);
        gl.uniform1i(u.uMask,0);
        gl.uniform4fv(u.uBox,box);
        gl.uniform4f(u.uTurn,s.cap[0]*k,s.cap[1]*k,Math.cos(s.cap[2]),Math.sin(s.cap[2]));
        gl.uniform3f(u.uRes,canvas.height,s.mode||0,look.glow);
        if(pr===ribbons){
          // The ring first, then the strands wound round the capsule, which lie nearest the eye.
          gl.drawArrays(gl.TRIANGLE_STRIP,data.wound*data.per,Math.floor(data.strands*part)*data.per);
          gl.drawArrays(gl.TRIANGLE_STRIP,0,data.wound*data.per);
        }else gl.drawArrays(gl.POINTS,0,data.keepPts+Math.floor(data.dust*part));
      }
    },
  };
}

// The page's part: start once the page has loaded, follow the theme and the pointer, and rest whenever the hero is out of sight.
{
  const field=$('.field'),canvas=field&&$('.strands',field),core=field&&$('.core',field),root=document.documentElement;
  const still=matchMedia('(prefers-reduced-motion: reduce)'),dark=matchMedia('(prefers-color-scheme: dark)');
  const saving=navigator.connection&&navigator.connection.saveData;
  if(canvas&&core&&!still.matches&&!saving){
    let F=null,off=null,raf=0,prev=0,drawn=0,drew=false,moved=0,age=0,t=0,seen=true,dead=false,level=0,strikes=0,scale=1,slow=1,room=1,ratio=0,count=0,spent=0,was='';
    let state={t:0,tilt:.38,yaw:0,light:false,cap:[0,0,0]};
    const aim={x:0,y:0},lean={x:0,y:0};
    const light=()=>(root.dataset.theme||(dark.matches?'dark':'light'))==='light';
    // Canvas pixels to a CSS pixel: the screen's own, two at most, fewer when frames run slow. It changes with the screen and the zoom.
    const dense=()=>Math.min(devicePixelRatio||1,2)*scale;
    const size=()=>{
      const w=field.clientWidth,h=field.clientHeight;
      if(!w||!h)return;
      const k=dense(),now=[w,h,k].join();
      if(now===was)return;
      was=now;ratio=k;
      // A small field is drawn with fewer strands, or they close up into a ball.
      room=Math.max(.5,Math.min(1,.5+.5*(w-340)/280));
      state.part=room*slow;
      // A canvas is cleared when its size changes, so it is drawn again at once.
      F.size(Math.round(w*k),Math.round(h*k),[core.offsetLeft*k,core.offsetTop*k,core.offsetWidth*k,core.offsetHeight*k]);
      F.draw(state);
    };
    // Back to the still: the canvas fades out over it, and then gives its memory back.
    const drop=()=>{const x=F.gl.getExtension('WEBGL_lose_context');if(x&&!F.gl.isContextLost())x.loseContext()};
    const halt=()=>{dead=true;cancelAnimationFrame(raf);raf=0;if(off){off();off=null}field.classList.remove('flowing');core.style.transform='';setTimeout(drop,900)};
    // How long one frame takes on this machine, in milliseconds: drawn once to warm up, then once more and waited for.
    const cost=()=>{
      const gl=F.gl,px=new Uint8Array(4),wait=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
      F.draw(state);wait();
      const t0=performance.now();
      F.draw(state);wait();
      return performance.now()-t0;
    };
    const frame=now=>{
      raf=requestAnimationFrame(frame);
      const real=now-prev;
      prev=now;
      // Frames that run slow, two spells running, step it down: a coarser canvas, then fewer strands, then the still.
      if(drew&&age>1.2&&real<200){
        spent+=real;
        if(++count===40){
          strikes=spent/count>26?strikes+1:0;
          if(strikes===2){
            strikes=0;level++;
            if(level===1&&(devicePixelRatio||1)>1.2){scale=.7;size()}
            else if(level<3){level=2;slow=.6}
            else return halt();
          }
          count=spent=0;
        }
      }
      // Sixty frames a second are plenty, and thirty while only the flow moves: a faster screen is not drawn to for nothing.
      const calm=now-moved>1600&&Math.abs(aim.x-lean.x)+Math.abs(aim.y-lean.y)<.004;
      drew=now-drawn>(calm?30:13);
      if(!drew)return;
      const dt=Math.min(.05,(now-drawn)/1000);
      drawn=now;
      // The still starts to move gently, and the view leans toward the pointer.
      age+=dt;
      const go=Math.min(1,age/2.4);
      t+=dt*go*go*(3-2*go);
      lean.x+=(aim.x-lean.x)*Math.min(1,dt*3);
      lean.y+=(aim.y-lean.y)*Math.min(1,dt*3);
      if(dense()!==ratio)size();
      const kc=field.clientWidth/880;
      const cap=[2.4*Math.sin(t*.47)-lean.x*5,3.6*Math.sin(t*.36)-lean.y*4,.014*Math.sin(t*.29)];
      core.style.transform=`translate(${(cap[0]*kc).toFixed(2)}px,${(cap[1]*kc).toFixed(2)}px) rotate(${cap[2].toFixed(4)}rad)`;
      state={t,tilt:.38+.03*Math.sin(t*.21)+lean.y*.1,yaw:.04*Math.sin(t*.16)+lean.x*.12,light:light(),cap,part:room*slow};
      F.draw(state);
    };
    const run=()=>{
      const on=seen&&!document.hidden&&!dead;
      if(on&&!raf){prev=drawn=performance.now();drew=false;count=spent=0;raf=requestAnimationFrame(frame)}
      else if(!on&&raf){cancelAnimationFrame(raf);raf=0}
    };
    const start=()=>{
      if(F||dead||still.matches)return;
      try{F=makeField(canvas,core)}catch(e){console.warn(e.message)}
      if(!F){dead=true;return}
      state.light=light();
      size();
      // A machine that needs long for one frame gets a coarser canvas and fewer strands, and one that still needs long keeps the still.
      if(cost()>9){
        scale=(devicePixelRatio||1)>1.2?.7:1;slow=.6;level=2;was='';
        size();
        if(cost()>9){dead=true;drop();return}
      }
      field.classList.add('flowing');
      const resized=new ResizeObserver(size),sight=new IntersectionObserver(es=>{seen=es[es.length-1].isIntersecting;run()});
      const point=e=>{
        if(e.pointerType==='touch'||!raf)return;
        const r=field.getBoundingClientRect();
        moved=e.timeStamp;
        aim.x=Math.max(-1,Math.min(1,(e.clientX-r.left-r.width/2)/innerWidth*2));
        aim.y=Math.max(-1,Math.min(1,(e.clientY-r.top-r.height/2)/innerHeight*2));
      },leave=()=>{aim.x=aim.y=0};
      resized.observe(field);sight.observe(field);
      document.addEventListener('visibilitychange',run);
      canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();halt()});
      if(still.addEventListener)still.addEventListener('change',()=>{if(still.matches)halt()});
      addEventListener('pointermove',point,{passive:true});
      root.addEventListener('pointerleave',leave);
      // Once the still is back for good, nothing is left watching the hero.
      off=()=>{
        resized.disconnect();sight.disconnect();
        document.removeEventListener('visibilitychange',run);
        removeEventListener('pointermove',point,{passive:true});
        root.removeEventListener('pointerleave',leave);
      };
      run();
    };
    // After the page has loaded and the capsule's picture is in, when the browser has a moment.
    const soon=()=>{
      if(!core.complete||!core.naturalWidth){core.addEventListener('load',soon,{once:true});return}
      if('requestIdleCallback' in window)requestIdleCallback(start,{timeout:900});else setTimeout(start,120);
    };
    if(document.readyState==='complete')soon();else addEventListener('load',soon,{once:true});
  }
}

}catch(e){setTimeout(()=>{throw e})}
})();
(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// texts.js
// Just text it: each chat ends on a reply, and with script that reply arrives as its phone comes into view, the way its app shows it.
// A reply is held back only while its phone waits just out of sight. A page read without script, captured whole, or scrolled past shows
// every message, and so does a reader who asked for reduced motion.
{
  const row=$('#assistant .tx-row'),phones=$$('#assistant .tx-ph');
  // On a narrow window the row is drawn sideways. There it takes the keyboard's focus, so the arrow keys can move it.
  if(row){
    const fit=()=>{
      if(row.scrollWidth>row.clientWidth+1){row.tabIndex=0;row.setAttribute('role','group');row.setAttribute('aria-label','Three chats. Scroll sideways for the next.')}
      else for(const a of ['tabindex','role','aria-label'])row.removeAttribute(a);
    };
    fit();
    addEventListener('resize',fit,{passive:true});
  }
  // A bubble is as wide as its longest line, as in the apps. A stylesheet leaves a bubble that wraps at its full measure,
  // so each one is measured as it is laid out and given that width, in ems, so it keeps it as the screen scales.
  // In WhatsApp and Telegram the time needs its room too: beside the last line where it fits, under it where it does not.
  // Left without a list, every bubble on the page; a reply held back is measured as it arrives, at the size the screens are then.
  const hug=(ms=$$('#assistant .tx-m'))=>{
    for(const m of ms){
      if(m.hidden||m.classList.contains('tx-pic')||m.classList.contains('tx-dots'))continue;
      m.style.width='';
      const box=$('.tx-t',m)||m,meta=$('.tx-meta',m),lines=[];
      for(const n of box.childNodes){
        if(n.nodeType===1&&n.classList.contains('vh'))continue;
        const r=document.createRange();
        r.selectNodeContents(n);
        for(const q of r.getClientRects())if(q.width>.5)lines.push(q);
      }
      if(!lines.length)continue;
      const left=Math.min(...lines.map(q=>q.left)),foot=Math.max(...lines.map(q=>q.bottom));
      let wide=Math.max(...lines.map(q=>q.right))-left;
      if(meta){
        const room=parseFloat(getComputedStyle(box,'::after').width)||0;
        const end=Math.max(...lines.filter(q=>q.bottom>foot-2).map(q=>q.right))-left;
        wide=Math.max(wide,meta.getBoundingClientRect().top>=foot-2?room:end+room);
      }
      const cs=getComputedStyle(m),need=wide+parseFloat(cs.paddingLeft)+parseFloat(cs.paddingRight);
      if(need<m.getBoundingClientRect().width-1)m.style.width=(need/parseFloat(cs.fontSize)+.04).toFixed(3)+'em';
    }
  };
  if(row){
    hug();
    // The screens scale with the window. A line can break elsewhere at another size, so the bubbles are measured again once it settles.
    let t=0;
    if('ResizeObserver' in window)new ResizeObserver(()=>{clearTimeout(t);t=setTimeout(hug,160)}).observe(row);
  }
  if(phones.length&&'IntersectionObserver' in window&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    // A phone is idle, then armed (its reply held back), then playing, then done.
    const state=new WeakMap(),runs=new WeakMap();
    const kind=ph=>['im','wa','tg'].find(k=>$('.tx-scr',ph).classList.contains('tx-'+k));
    const list=ph=>$('.tx-msgs',ph),late=ph=>$$('[data-late]',ph),last=ph=>$('[data-last]',ph);
    // The line under the name in the bar: "online" or "bot", and "typing…" while a reply is written.
    const sub=(ph,text)=>{const s=$('.tx-sub',ph);if(!s)return;if(!s.dataset.was)s.dataset.was=s.textContent;s.textContent=text||s.dataset.was;s.classList.toggle('tx-busy',!!text)};
    // A thread stands on its last message. When that changes, what was there keeps its place for a moment and then moves up.
    const grow=(ol,change)=>{
      const before=ol.offsetHeight;
      change();
      const by=ol.offsetHeight-before;
      if(!by)return;
      ol.style.transition='none';ol.style.transform='translateY('+by+'px)';
      void ol.offsetHeight;
      ol.style.transition='';ol.style.transform='';
    };
    const arrive=(ol,el)=>grow(ol,()=>{el.hidden=false;hug([el]);el.classList.add('tx-pop')});
    // What each app shows before a reply: iMessage, three dots in a bubble; WhatsApp, the ticks turn blue and the bar says typing;
    // Telegram, the second tick, typing in the bar, and then your own answer goes out with one tick and gets its second.
    const SHOW={
      async im(ph,go){
        const ol=list(ph),dots=$('.tx-dots',ol),[reply]=late(ph);
        await go(500);arrive(ol,dots);
        await go(1500);grow(ol,()=>{dots.hidden=true;reply.hidden=false;hug([reply]);reply.classList.add('tx-pop')});
      },
      async wa(ph,go){
        const ol=list(ph),[reply]=late(ph);
        await go(450);last(ph).classList.remove('tx-unread');
        await go(450);sub(ph,'typing…');
        await go(1400);arrive(ol,reply);sub(ph);
      },
      async tg(ph,go){
        const ol=list(ph),[reply,mine]=late(ph);
        await go(450);last(ph).classList.remove('tx-one');
        await go(400);sub(ph,'typing…');
        await go(1300);arrive(ol,reply);sub(ph);
        await go(1100);mine.classList.add('tx-one');arrive(ol,mine);
        await go(650);mine.classList.remove('tx-one');
      },
    };
    const arm=ph=>{
      state.set(ph,'armed');
      for(const el of late(ph))el.hidden=true;
      const mark={wa:'tx-unread',tg:'tx-one'}[kind(ph)];
      if(mark)last(ph).classList.add(mark);
    };
    // Everything as the page is written: every message there, nothing mid-way. A reply that was still arriving is let go of
    // first: while it grows into place it is drawn smaller than it is, and would be measured so.
    const settle=(ph,to)=>{
      const run=runs.get(ph);if(run)run.live=false;
      for(const el of late(ph)){el.hidden=false;el.classList.remove('tx-one','tx-pop')}
      const dots=$('.tx-dots',ph);if(dots)dots.hidden=true;
      hug(late(ph));
      const l=last(ph);if(l)l.classList.remove('tx-unread','tx-one');
      sub(ph);
      const ol=list(ph);ol.style.transition='none';ol.style.transform='';void ol.offsetHeight;ol.style.transition='';
      state.set(ph,to);
    };
    const play=async(ph,after)=>{
      const run={live:true};runs.set(ph,run);state.set(ph,'playing');
      const go=ms=>new Promise((yes,no)=>setTimeout(()=>run.live?yes():no(run),ms));
      try{await go(after);await SHOW[kind(ph)](ph,go);if(run.live)state.set(ph,'done')}
      catch(e){if(e!==run)throw e}
    };
    const unseen=r=>r.top>=innerHeight||r.bottom<=0||r.left>=innerWidth||r.right<=0;
    // Near: the row is within most of a window's height of the window. A phone out of sight then (below, above, or further along the row)
    // is armed; one already in sight is left as written. When the row is far again, whatever was not played is put back as written.
    const near=new IntersectionObserver(es=>{
      const on=es[es.length-1].isIntersecting;
      for(const ph of phones){
        const s=state.get(ph)||'idle';
        if(on){if(s==='idle'){if(unseen(ph.getBoundingClientRect()))arm(ph);else state.set(ph,'done')}}
        else if(s==='armed')settle(ph,'idle');
        else if(s==='playing')settle(ph,'done');
      }
    },{rootMargin:'75% 0px 75% 0px'});
    // In view: most of the phone is on screen. Those that start together go one after another.
    const view=new IntersectionObserver(es=>{
      let k=0;
      for(const e of es){
        const ph=e.target,s=state.get(ph);
        // On a window shorter than the phone, most of what can show counts.
        if(s==='armed'&&e.intersectionRatio>=Math.min(.6,.75*innerHeight/e.boundingClientRect.height))play(ph,k++*850);
        else if(s==='playing'&&!e.isIntersecting)settle(ph,'done');
      }
    },{threshold:[0,.15,.3,.45,.6]});
    near.observe(row);
    for(const ph of phones)view.observe(ph);
  }
}

}catch(e){setTimeout(()=>{throw e})}
})();
(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// dl.js
// The download for this machine is the filled one, in the hero and in the download field; it is written as macOS, so only Linux moves it.
// A phone (iPhone, iPod, an Android phone) cannot run Pill: there the hero adds the link to send yourself (.ml-box, send-link.js).
// A tablet and a computer never get it: an iPad (or an iPad that says it is a Mac) and ChromeOS count as desks, as do Mac, Linux and Windows.
// Without this script, a phone-sized window that is not a known desk gets the link by width alone (site.css).
{
  const ua=navigator.userAgent||'',pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const phone=/iPhone|iPod/i.test(ua)||(/Android/i.test(ua)&&/Mobile/i.test(ua));
  const desk=!phone&&(/Mac|Linux|X11|CrOS|Chrome OS|Win/i.test(pf)||/CrOS|iPad/i.test(ua));
  document.documentElement.classList.add(phone?'is-phone':desk?'is-desk':'is-other');
  if(!phone&&/Linux|X11/i.test(pf)&&!/Android/i.test(ua))for(const a of $$('.os[data-os]'))a.classList.toggle('dose',a.dataset.os==='linux');
}

}catch(e){setTimeout(()=>{throw e})}
})();
(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// send-link.js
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

}catch(e){setTimeout(()=>{throw e})}
})();
