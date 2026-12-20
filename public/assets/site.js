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
let timer;
function notice(message) {
  clearTimeout(timer);
  $('.toast').textContent = message;
  timer = setTimeout(() => { $('.toast').textContent = ''; }, 3500);
}
async function copy(text, success) {
  try {
    await navigator.clipboard.writeText(text);
    notice(success);
  } catch {
    const output = $('.toast');
    clearTimeout(timer);
    output.textContent = text;
    const range = document.createRange();
    range.selectNodeContents(output);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    timer = setTimeout(() => { output.textContent = ''; }, 12000);
  }
}
$('#terminal').onclick = () => copy($('.command code').textContent, 'Install command copied');

const ns='http://www.w3.org/2000/svg'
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
choose('#mind .choices button','.threads > article')
choose('#outcomes .choices button','.plans article')
choose('#files button','.book > *')
choose('[data-file]','#doc0-0 .dv-file')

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
// One mind, many moving parts. The three threads of a scene stand side by side on one clock, and their rows are moments.
// As the section is first seen, and whenever a scene is chosen, its moments are gone through once: a row arrives in every
// thread at the same instant, with the line of that moment across all of them. Nothing is hidden for it: until it starts, and
// with reduced motion, every row is simply there.
{
  const scenes=$$('.threads > article'),tabs=$$('#mind .choices button');
  let timers=[];
  const stop=()=>{timers.forEach(clearTimeout);timers=[];for(const s of scenes){s.classList.remove('going');for(const n of $$('.on',s))n.classList.remove('on')}};
  const go=scene=>{
    stop();
    if(reduced.matches||!scene)return;
    const lanes=$$('.lane',scene),back=$('.back',scene),now=$('.now',scene);
    const rows=lanes.map(l=>$$('ol > li',l));
    const moment=k=>{
      for(const r of rows)if(r[k])r[k].classList.add('on');
      const first=rows[0]&&rows[0][k];
      if(first)now.style.transform='translateY('+first.offsetTop+'px)';
    };
    scene.classList.add('going');
    moment(0);
    timers=[
      setTimeout(()=>moment(1),1200),
      setTimeout(()=>moment(2),2700),
      setTimeout(()=>{back.classList.add('on');now.style.transform='translateY('+back.offsetTop+'px)'},4000),
      setTimeout(()=>{scene.classList.remove('going')},5600),
    ];
  };
  const shown=()=>scenes.find(s=>!s.hidden);
  // Choosing a scene shows it (site.js) and goes through it.
  tabs.forEach((t,i)=>t.addEventListener('click',()=>go(scenes[i])));
  if('IntersectionObserver' in window&&scenes.length){
    const box=$('.threads');
    const watch=new IntersectionObserver(seen=>{if(seen[0].isIntersecting){watch.disconnect();go(shown())}},{threshold:.45});
    watch.observe(box);
  }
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

// projects.js
const examples = [
  {
    "name": "Growth Fund II",
    "threads": [
      "Closing checklist",
      "Exit scenarios",
      "Investor questions",
      "Commitments ledger",
      "Tax estimates",
      "Signature pages",
      "Reserves plan",
      "Competitor notes",
      "Bank mandates",
      "Annual report",
      "Audit pack",
      "Cap tables",
      "Legal diligence",
      "Foreign filings",
      "Data room",
      "Expense reports",
      "Technical diligence",
      "Financial diligence",
      "Year-end close",
      "Pro rata rights",
      "Co-investor list",
      "Auditor questions",
      "Website news",
      "Subscription papers",
      "Metric requests",
      "Voting record",
      "Deal pipeline",
      "New investor forms",
      "Credit line",
      "Withholding tax",
      "Tax forms",
      "Convertible notes",
      "Board calendar",
      "Fund III deck",
      "Runway watch",
      "Board minutes",
      "Fund terms summary",
      "Portfolio hiring",
      "Committee minutes",
      "Fee offsets",
      "Portfolio valuations",
      "Impact report",
      "Board decks",
      "Vendor contracts",
      "Wire instructions",
      "Follow-on model",
      "Sourcing list",
      "Compliance calendar",
      "Side letters",
      "Portfolio numbers",
      "Press mentions",
      "Investor tax packs",
      "Newsletter",
      "Accounting",
      "Information rights",
      "Pipeline review",
      "Background checks",
      "Board seat tracker",
      "Comparable companies",
      "Audit confirmations",
      "Annual meeting",
      "Capital call 7",
      "Fair value memo",
      "Follow-on memo",
      "Bridge round",
      "Q3 investor letter",
      "Fund one-pager",
      "Carry model",
      "Portfolio dashboard",
      "Quarterly report",
      "Regulatory filing",
      "Distribution notice",
      "Term sheet review",
      "Committee pack",
      "Deal memo",
      "Secondary offer",
      "Capital accounts",
      "Investor checks",
      "Intro requests",
      "Thesis notes",
      "Founder updates",
      "Reference calls",
      "Investor updates",
      "Sector report",
      "Investor portal",
      "Sanctions screening",
      "Advisory board notes",
      "Cash forecast",
      "Customer calls",
      "Valuation policy",
      "Fee calculation",
      "Conflicts register",
      "Event invites",
      "Analyst hiring",
      "Market map",
      "Legal bills",
      "Prospect list",
      "Payments",
      "Bank reconciliation",
      "Identity checks",
      "Insurance renewal",
      "Expense allocation",
      "Budget against actual",
      "Drawdown schedule"
    ],
    "lines": {
      "Annual meeting": "Holding its slides for Q3 investor letter",
      "Capital call 7": "Drafting 38 notices from Commitments ledger",
      "Tax estimates": "Waiting for the final numbers in Audit pack",
      "Q3 investor letter": "Drafted in your voice from Portfolio valuations",
      "Audit pack": "Pulling the support behind Portfolio valuations",
      "Deal memo": "Building its model from Data room",
      "Investor portal": "Statements match Commitments ledger",
      "Board decks": "9 decks read, 3 risks flagged for Monday",
      "Payments": "4 payments made this week, all matched",
      "Accounting": "October is closed, November is open",
      "Insurance renewal": "Quote checked against last year, cover unchanged"
    },
    "asks": [
      {
        "route": [
          [
            "Q3 investor letter",
            "Drafted in your voice from Portfolio valuations",
            "Approved. Going out through Investor portal"
          ],
          [
            "Investor portal",
            "Statements match Commitments ledger",
            "Posting Q3 investor letter to all 38"
          ],
          [
            "Annual meeting",
            "Holding its slides for Q3 investor letter",
            "Building its slides from Q3 investor letter"
          ]
        ],
        "act": "Approve",
        "detail": [
          "4 pages, from the closed valuations",
          "Going to 38 investors today"
        ]
      },
      {
        "route": [
          [
            "Insurance renewal",
            "Quote checked against last year, cover unchanged",
            "Renewed for a year, and handed to Payments"
          ],
          [
            "Payments",
            "4 payments made this week, all matched",
            "Paid $4,800 and sent the invoice to Accounting"
          ],
          [
            "Accounting",
            "October is closed, November is open",
            "Filed the invoice from Payments under insurance"
          ]
        ],
        "act": "Pay",
        "detail": [
          "$4,800, the same cover as last year",
          "Invoice filed by Accounting"
        ]
      }
    ]
  },
  {
    "name": "Booking app",
    "threads": [
      "Push notifications",
      "Release notes",
      "Data export",
      "Dark mode",
      "Accessibility pass",
      "Time zones",
      "Group bookings",
      "Screen reader labels",
      "Blog post",
      "Tablet layout",
      "Partner API",
      "Sign-in with Apple",
      "Demo video",
      "Churn report",
      "Gift cards",
      "Load test",
      "Help center",
      "Uptime alerts",
      "Offline mode",
      "Reviews prompt",
      "Pricing page",
      "Calendar sync",
      "API docs",
      "Press kit",
      "Customer survey",
      "Status page",
      "Privacy policy",
      "No-show fees",
      "Flaky tests",
      "Referral codes",
      "Crash reports",
      "Launch email",
      "Backup test",
      "Win-back emails",
      "Support replies",
      "Feature requests",
      "Crash on resume",
      "Database upgrade",
      "Roadmap",
      "Recurring bookings",
      "App Store page",
      "Payment retries",
      "Free trial emails",
      "Staff calendars",
      "Account deletion",
      "Weekly numbers",
      "Website refresh",
      "Beta testers",
      "Release 4.2",
      "Error tracking",
      "Battery drain fix",
      "Onboarding",
      "Code review",
      "Dependency updates",
      "Refund flow",
      "Security review",
      "Pricing test",
      "Waitlist",
      "Social posts",
      "Slow search fix",
      "Reminders",
      "Bug triage",
      "Play Store listing",
      "Tax by country",
      "Translations"
    ],
    "lines": {
      "Help center": "Retaking 9 screenshots to match Release 4.2",
      "Reminders": "Adding a first-week nudge, after Churn report",
      "Support replies": "41 answered, 3 about the fix in Release 4.2",
      "Release 4.2": "Offline mode and Waitlist tested together",
      "Launch email": "Written, and sent once Release 4.2 is live",
      "Translations": "Updating Spanish and German for Waitlist",
      "App Store page": "New screenshots ready for Release 4.2",
      "Security review": "2 issues found in the sign-in, and both fixed",
      "Uptime alerts": "Quiet for six days, and still watching",
      "Social posts": "Three posts drafted for the launch"
    },
    "asks": [
      {
        "route": [
          [
            "Release 4.2",
            "Offline mode and Waitlist tested together",
            "Live, and rolling out to everyone this hour"
          ],
          [
            "Help center",
            "Retaking 9 screenshots to match Release 4.2",
            "Publishing 9 new screenshots for Release 4.2"
          ],
          [
            "Uptime alerts",
            "Quiet for six days, and still watching",
            "Watching Release 4.2 roll out, ready to fix"
          ]
        ],
        "act": "Go live",
        "detail": [
          "2 changes, tested together",
          "Help center and Uptime alerts were told"
        ]
      },
      {
        "route": [
          [
            "Launch email",
            "Written, and sent once Release 4.2 is live",
            "Approved, and timed to go out with Release 4.2"
          ],
          [
            "Social posts",
            "Three posts drafted for the launch",
            "Scheduled for the same hour as Launch email"
          ],
          [
            "Support replies",
            "41 answered, 3 about the fix in Release 4.2",
            "Briefed on what Launch email announces"
          ]
        ],
        "act": "Approve",
        "detail": [
          "Goes out once the release is live",
          "Timed to the release, with the posts"
        ]
      }
    ]
  },
  {
    "name": "Summer campaign",
    "threads": [
      "Case study",
      "Motion graphics",
      "Call sheets",
      "Permits",
      "Award entry",
      "Week 1 results",
      "Key visual",
      "Asset library",
      "Test plan",
      "Shoot wrap",
      "Location scout",
      "Story ads",
      "Usage rights",
      "Subtitles",
      "Press release",
      "Competitor watch",
      "Photographer brief",
      "Wrap report",
      "Behind the scenes",
      "Sound mix",
      "Trend scan",
      "Alt text",
      "Sample kits",
      "Creator contracts",
      "Copy deck",
      "Illustration set",
      "Media plan",
      "Creator briefs",
      "Tuning notes",
      "Photo retouch",
      "Launch event",
      "Client review",
      "Accessibility check",
      "Film storyboard",
      "Freelancer bookings",
      "Press list",
      "Vertical edits",
      "Talent releases",
      "Icon set",
      "Crew catering",
      "Moodboard",
      "Props list",
      "Weekly report",
      "Hashtag check",
      "Search ads",
      "Colour grade",
      "Shoot schedule",
      "Ad schedule",
      "Casting",
      "Landing page",
      "Tracking links",
      "Results report",
      "Billboard",
      "File naming",
      "Legal review",
      "Survey results",
      "Colour palette",
      "Radio script",
      "Music licence",
      "Bus shelters",
      "Shot list",
      "Invoices",
      "Shop displays",
      "Travel bookings",
      "Edit notes",
      "Wardrobe",
      "Statement of work",
      "Logo animation",
      "Print ads",
      "Type choices",
      "Studio calendar",
      "Budget tracker",
      "Podcast read",
      "Claims check",
      "Creator posts",
      "Translations",
      "Guest list",
      "Thank-you notes",
      "Campaign idea",
      "Ad sizes",
      "Banner ads",
      "Timesheets",
      "Email series",
      "Insurance",
      "Audience research",
      "Cutdowns",
      "Client deck",
      "Deliverables list",
      "Social templates",
      "Voiceover",
      "Retainer report"
    ],
    "lines": {
      "Print ads": "Matching its colours to Key visual",
      "Cutdowns": "Cutting 6, 15 and 30 seconds for Media plan",
      "Landing page": "Waiting for the hero shot from Photo retouch",
      "Key visual": "3 routes, each drawn to the line in Campaign idea",
      "Translations": "5 languages done, from the final Copy deck",
      "Creator briefs": "12 sent, each with the line from Copy deck",
      "Budget tracker": "Updated with the fee in Music licence",
      "Weekly report": "Written from what every thread did this week",
      "Creator contracts": "12 drafted, checked against Usage rights"
    },
    "asks": [
      {
        "route": [
          [
            "Key visual",
            "3 routes, each drawn to the line in Campaign idea",
            "Approved, and now the look of the whole campaign"
          ],
          [
            "Print ads",
            "Matching its colours to Key visual",
            "Set in 3 sizes, in the look of Key visual"
          ],
          [
            "Cutdowns",
            "Cutting 6, 15 and 30 seconds for Media plan",
            "Opening every cut on the frame from Key visual"
          ]
        ],
        "act": "Approve",
        "detail": [
          "3 routes, from the approved idea",
          "Print ads and Cutdowns have it"
        ]
      },
      {
        "route": [
          [
            "Creator contracts",
            "12 drafted, checked against Usage rights",
            "Sent to 12 creators to sign"
          ],
          [
            "Creator briefs",
            "12 sent, each with the line from Copy deck",
            "Sent as each creator signs Creator contracts"
          ],
          [
            "Budget tracker",
            "Updated with the fee in Music licence",
            "Holding $18,000 for fees, from Creator contracts"
          ]
        ],
        "act": "Send",
        "detail": [
          "12 contracts, checked against usage rights",
          "12 creators, to sign this week"
        ]
      }
    ]
  },
  {
    "name": "Sleep study",
    "threads": [
      "Preregistration",
      "Power analysis",
      "Paper draft",
      "Pilot results",
      "Robustness checks",
      "Co-author edits",
      "Missing data",
      "Poster",
      "Coding scheme",
      "Ethics renewal",
      "Conference talk",
      "Data management plan",
      "Sample size",
      "Interview transcripts",
      "Participant payments",
      "Figures",
      "Supplement",
      "Travel grant",
      "Sensor calibration",
      "Literature review",
      "Follow-up survey",
      "Grant report",
      "Equipment loans",
      "Effect sizes",
      "Press summary",
      "Sleep diaries",
      "Next grant",
      "Open review",
      "Student projects",
      "Reference list",
      "Data cleaning",
      "Lab meeting notes",
      "Lab budget",
      "Analysis",
      "Code and data",
      "Thesis chapter",
      "Dataset licence",
      "Plain summary",
      "Methods",
      "Related work watch",
      "Cover letter",
      "Teaching slides",
      "Reading group",
      "Collaborator emails",
      "Recruitment",
      "Consent forms",
      "Journal shortlist",
      "Ethics amendment",
      "Abstract",
      "Replication plan",
      "Reviewer replies",
      "Outlier checks"
    ],
    "lines": {
      "Cover letter": "Drafted around the answers in Reviewer replies",
      "Figures": "Redrawing figure 2 from the rerun in Analysis",
      "Methods": "Says why 6 people were left out of Data cleaning",
      "Reviewer replies": "14 answers, from the rerun in Analysis",
      "Paper draft": "Rewriting its results to match Analysis",
      "Reference list": "2 retracted papers dropped, after Literature review",
      "Code and data": "Packaging both, so anyone can rerun Analysis",
      "Conference talk": "12 slides, with the plots from Figures",
      "Grant report": "Year 2 written up from Paper draft",
      "Lab budget": "8% left for the year, sensors ordered",
      "Next grant": "Outline drafted, waiting on year 2"
    },
    "asks": [
      {
        "route": [
          [
            "Reviewer replies",
            "14 answers, from the rerun in Analysis",
            "Sent to the journal with the revised paper"
          ],
          [
            "Cover letter",
            "Drafted around the answers in Reviewer replies",
            "Sent with it, pointing to Reviewer replies"
          ],
          [
            "Conference talk",
            "12 slides, with the plots from Figures",
            "Says the paper is in revision, after Reviewer replies"
          ]
        ],
        "act": "Send",
        "detail": [
          "14 points answered with the new analysis",
          "With the revised paper"
        ]
      },
      {
        "route": [
          [
            "Grant report",
            "Year 2 written up from Paper draft",
            "Approved and filed with the funder"
          ],
          [
            "Lab budget",
            "8% left for the year, sensors ordered",
            "Closed year 2 to match Grant report"
          ],
          [
            "Next grant",
            "Outline drafted, waiting on year 2",
            "Started from what Grant report promises next"
          ]
        ],
        "act": "Approve",
        "detail": [
          "Year 2, written from the paper draft",
          "Filed with the funder"
        ]
      }
    ]
  },
  {
    "name": "Ceramics shop",
    "threads": [
      "Lifestyle shoot",
      "Instagram posts",
      "Packaging",
      "Insurance",
      "Profit by product",
      "Stockist map",
      "Gift cards",
      "Welcome emails",
      "Monthly report",
      "Market stall",
      "Customs forms",
      "Studio open day",
      "Customer survey",
      "Glaze recipes",
      "Sales tax",
      "Reviews",
      "Currency prices",
      "Cash forecast",
      "Abandoned baskets",
      "Photo backdrop",
      "Collaboration",
      "Newsletter",
      "Bundle offers",
      "New shapes",
      "Blog",
      "Wholesale list",
      "Ads",
      "Loyalty points",
      "Gift wrap",
      "Workshop tickets",
      "Press requests",
      "Search listings",
      "Restock alerts",
      "Pinterest boards",
      "Holiday calendar",
      "Helper hours",
      "Shop policies",
      "Cost per piece",
      "Seconds sale",
      "Kiln schedule",
      "Autumn collection",
      "Supplier prices",
      "Site speed",
      "Trade fair",
      "Product descriptions",
      "Class schedule",
      "Slow sellers",
      "Stock count",
      "Firing log",
      "Breakage report",
      "Bestsellers",
      "Shipping labels",
      "Discount codes",
      "Supplier visit",
      "Customer replies",
      "Café orders",
      "Care cards",
      "Price check",
      "Gift guide",
      "Photo shoot plan",
      "Preorders",
      "Studio rent",
      "Clay and glaze order",
      "Payment methods",
      "Winter collection",
      "Size guide",
      "Short videos",
      "Checkout test",
      "Returns",
      "Colour tests",
      "Charity auction",
      "Courier claims",
      "Shipping rates",
      "Marketplace listing",
      "Custom orders",
      "Bookkeeping",
      "Wedding registry",
      "Product photos"
    ],
    "lines": {
      "Newsletter": "Waiting for Autumn collection to go live",
      "Ads": "Pausing the mugs that sold out, by Stock count",
      "Holiday calendar": "Setting last order dates from Shipping rates",
      "Autumn collection": "18 pieces listed, shot in Product photos",
      "Clay and glaze order": "$312 with your supplier, from Stock count",
      "Wholesale list": "Pricing for 4 cafés from Cost per piece",
      "Customer replies": "Giving restock dates from Stock count",
      "Market stall": "Packing list made from Stock count",
      "Instagram posts": "Nine posts drafted for the autumn pieces",
      "Bookkeeping": "October closed, sales tax set aside",
      "Kiln schedule": "Two firings this week, both full"
    },
    "asks": [
      {
        "route": [
          [
            "Autumn collection",
            "18 pieces listed, shot in Product photos",
            "Live in your shop, all 18 pieces"
          ],
          [
            "Newsletter",
            "Waiting for Autumn collection to go live",
            "Sending, now that Autumn collection is live"
          ],
          [
            "Instagram posts",
            "Nine posts drafted for the autumn pieces",
            "Posting three pieces from Autumn collection"
          ]
        ],
        "act": "Go live",
        "detail": [
          "18 pieces, with photos and prices",
          "18 pieces in your shop"
        ]
      },
      {
        "route": [
          [
            "Clay and glaze order",
            "$312 with your supplier, from Stock count",
            "Paid, and arriving on Thursday"
          ],
          [
            "Bookkeeping",
            "October closed, sales tax set aside",
            "Filed Clay and glaze order as supplies"
          ],
          [
            "Kiln schedule",
            "Two firings this week, both full",
            "Planned around Clay and glaze order"
          ]
        ],
        "act": "Pay",
        "detail": [
          "$312 with your supplier",
          "$312 to your supplier"
        ]
      }
    ]
  },
  {
    "name": "Our wedding",
    "threads": [
      "Invitations",
      "Dress fittings",
      "Drinks",
      "Honeymoon",
      "Playlist",
      "Signs",
      "Supplier payments",
      "Menu cards",
      "Vows",
      "Thank-you notes",
      "Rehearsal dinner",
      "Guest list",
      "Venue",
      "Hotel rooms",
      "Seating plan",
      "Speeches",
      "Brunch",
      "Place cards",
      "Suits",
      "Catering",
      "Hair and makeup",
      "Gift list",
      "Kids’ table",
      "Rain plan",
      "Website",
      "Flowers",
      "Photo booth",
      "Ceremony",
      "Marriage licence",
      "Shuttle bus",
      "Lighting",
      "Airport pickups",
      "Music",
      "Day plan",
      "Rings",
      "Decorations",
      "Budget",
      "Photographer",
      "Cake"
    ],
    "lines": {
      "Budget": "$1,400 left, after the quote in Catering",
      "Seating plan": "Redone for 94, after six said no in Guest list",
      "Flowers": "Ordering one table fewer, after Seating plan",
      "Catering": "Menu for 94, planned from Guest list",
      "Airport pickups": "Timing 14 arrivals around Day plan",
      "Website": "Kept up to date with Hotel rooms and the Day plan",
      "Photographer": "Booked, with a shot list that follows Day plan",
      "Supplier payments": "3 deposits due, checked against Budget",
      "Honeymoon": "Flights held for 48 hours, 3 hotels to choose from",
      "Thank-you notes": "Addresses ready, from Guest list"
    },
    "asks": [
      {
        "route": [
          [
            "Catering",
            "Menu for 94, planned from Guest list",
            "Confirmed with the caterer for 94"
          ],
          [
            "Budget",
            "$1,400 left, after the quote in Catering",
            "Settled at $1,400 left, with Catering confirmed"
          ],
          [
            "Seating plan",
            "Redone for 94, after six said no in Guest list",
            "Marking the 7 vegetarian seats, from Catering"
          ]
        ],
        "act": "Confirm",
        "detail": [
          "94 guests, 7 vegetarian, $6,200",
          "For 94, 7 of them vegetarian"
        ]
      },
      {
        "route": [
          [
            "Honeymoon",
            "Flights held for 48 hours, 3 hotels to choose from",
            "Booked two flights and seven nights"
          ],
          [
            "Website",
            "Kept up to date with Hotel rooms and the Day plan",
            "Says you are away for a week, from Honeymoon"
          ],
          [
            "Thank-you notes",
            "Addresses ready, from Guest list",
            "Set for the week after Honeymoon"
          ]
        ],
        "act": "Book",
        "detail": [
          "Flights held for 48 hours",
          "Two flights and seven nights"
        ]
      }
    ]
  }
]
// Formula engine adapted from the flagship page for Valuations and Order.
// Every cell is a field. A cell that starts with = is worked out from numbers, other cells, + - * / and brackets, and from SUM, AVERAGE, MIN, MAX and ROUND
// over cells or a range (B2:B7). A cell shows its value until it takes the focus, then what it really holds, which the bar over the grid shows too and can change.
// Whatever on the page is marked data-bind="sheet!CELL" follows that cell: the figures in a letter, the amount on an ask.
// Nothing is evaluated as script: the page's policy forbids it, and so does this.
{
  const FMT={n1:v=>v.toFixed(1),n2:v=>v.toFixed(2),x2:v=>v.toFixed(2)+'×',i:v=>String(Math.round(v)),m1:v=>'$'+v.toFixed(1)+'m',d0:v=>'$'+Math.round(v).toLocaleString('en-US')};
  const fmt=(v,f)=>typeof v!=='number'?v:!isFinite(v)?'#ERR':FMT[f]?FMT[f](v):String(Math.round(v*1e6)/1e6);
  const sum=a=>a.reduce((x,y)=>x+y,0);
  const FN={SUM:sum,AVERAGE:a=>sum(a)/a.length,MIN:a=>Math.min(...a),MAX:a=>Math.max(...a),ROUND:a=>{const p=10**(a[1]||0);return Math.round(a[0]*p)/p}};
  const REF=/^[A-Z]\d\d?$/,NUM=/^[-+]?(\d+\.?\d*|\.\d+)$/;
  const work=(src,cell)=>{
    const t=src.toUpperCase().match(/\d*\.?\d+|[A-Z]+\d*|[^\sA-Z\d]/g)||[];let i=0;
    const num=v=>{if(typeof v!=='number'||isNaN(v))throw 0;return v};
    const expr=()=>{let v=term();while(t[i]==='+'||t[i]==='-')v=t[i++]==='+'?v+term():v-term();return v};
    const term=()=>{let v=fac();while(t[i]==='*'||t[i]==='/')v=t[i++]==='*'?v*fac():v/fac();return v};
    const fac=()=>{
      const k=t[i++];
      if(k==='-')return -fac();
      if(k==='+')return fac();
      if(k==='('){const v=expr();if(t[i++]!==')')throw 0;return v}
      if(/^[\d.]/.test(k||''))return +k;
      if(REF.test(k||'')){const v=cell(k);return v===''?0:num(v)}
      if(!FN[k]||t[i++]!=='(')throw 0;
      const a=[];
      while(t[i]!==')'){
        if(REF.test(t[i]||'')&&t[i+1]===':'&&REF.test(t[i+2]||'')){
          const p=t[i],q=t[i+2];i+=3;
          for(let c=p.charCodeAt(0);c<=q.charCodeAt(0);c++)for(let r=+p.slice(1);r<=+q.slice(1);r++){const v=cell(String.fromCharCode(c)+r);if(typeof v==='number')a.push(num(v))}
        }else a.push(expr());
        if(t[i]===',')i++;else if(t[i]!==')')throw 0;
      }
      i++;if(!a.length)throw 0;return FN[k](a);
    };
    const v=expr();if(i<t.length)throw 0;return v;
  };
  for(const root of $$('.sh')){
    const ins=$$('.sg input',root),raw={},by={},at=$('.fx-a',root),bar=$('.fx-in',root);let cur=ins[0],was='',memo={},shown=false;
    for(const n of [...ins,bar]){n.autocomplete='off';n.spellcheck=false;n.setAttribute('autocapitalize','off')}
    for(const n of ins){raw[n.dataset.c]=n.value;by[n.dataset.c]=n}
    // What a cell is worth: a number ($1,200 is one), some words, or what its formula works out to, each worked out once a pass (memo).
    // A cell that leads back to itself is an error, not a loop: it is marked as one before it is worked out, so meeting it again on the way ends there.
    const val=c=>{
      if(c in memo)return memo[c];
      const r=(raw[c]||'').trim();
      if(r[0]!=='='){const n=r.replace(/^\$/,'').replace(/(\d),(?=\d{3}(\D|$))/g,'$1');return memo[c]=NUM.test(n)?+n:r}
      memo[c]=NaN;
      try{memo[c]=work(r.slice(1),val)}catch(e){}
      return memo[c];
    };
    const show=()=>{
      memo={};
      for(const n of ins){
        const value=val(n.dataset.c), format=n.dataset.f;
        const blank=!n.defaultValue && value==='';
        const invalid=format!=='t' && !blank && !Number.isFinite(value);
        n.setAttribute('aria-invalid',String(invalid));
        const display=invalid?'#ERR':fmt(value,format);
        n.dataset.display=display;
        if(n!==document.activeElement)n.value=display;
      }
      // Whatever follows a cell changes with it, in the same pass: a figure that changed is marked for a moment, wherever it is written.
      for(const b of $$(`[data-bind^="${root.dataset.sheet}!"]`)){
        const t=fmt(val(b.dataset.bind.split('!')[1]),b.dataset.f);
        if(b.textContent===t)continue;
        b.textContent=t;
        if(shown)animate(b,'tick');
      }
      shown=true;
    };
    const pick=n=>{cur.classList.remove('at');cur=n;n.classList.add('at');at.textContent=n.dataset.c;if(document.activeElement!==bar)bar.value=raw[n.dataset.c]};
    // A cell shows what it really holds while it has the focus. What it held then (was) is what Escape goes back to.
    root.addEventListener('focusin',e=>{
      const n=e.target;
      if(n.dataset.c){pick(n);n.value=raw[n.dataset.c];n.select()}
      if(n.dataset.c||n===bar)was=raw[cur.dataset.c];
    });
    root.addEventListener('focusout',e=>{if(e.target.dataset.c)show()});
    root.addEventListener('input',e=>{
      const n=e.target;
      if(n===bar)raw[cur.dataset.c]=bar.value;else if(n.dataset.c){raw[n.dataset.c]=n.value;bar.value=n.value}else return;
      show();root.dispatchEvent(new CustomEvent('sheet',{bubbles:true}));
    });
    root.addEventListener('keydown',e=>{
      const n=e.target,c=cur.dataset.c;
      // Escape first takes back what was being typed. Leave the other edits alone.
      if(e.key==='Escape'){
        if((n===bar||n===cur)&&raw[c]!==was){e.preventDefault();raw[c]=bar.value=was;if(n===cur){n.value=was;n.select()}show();root.dispatchEvent(new CustomEvent('sheet'))}
        return;
      }
      // Enter and the up and down arrows move along a column, as a spreadsheet's do. From the bar, Enter goes back to the cell.
      const d=e.key==='Enter'?(e.shiftKey?-1:1):e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;
      if(!d)return;
      if(n===bar){if(e.key==='Enter'){e.preventDefault();cur.focus()}return}
      if(!n.dataset.c)return;
      const to=by[c[0]+(+c.slice(1)+d)];
      if(to){e.preventDefault();to.focus()}
    });
    // The sheet opens on its first figure, ringed and ready to be changed.
    show();pick(ins.find(n=>n.inputMode==='decimal'&&NUM.test(n.defaultValue))||cur);
  }
}

// File edits stay in the mounted sheets. Each decision belongs to one route.
const model = examples.map(example=>({...example, active:0,done:[false,false]}))
const picks = $$('#projects .choices button')
// Each project's two Asks and their answers are on the page (02-projects.html); the open project's are shown.
const askButtons = $$('#asks button')
const answers = $$('.decision .resolve')
const mine = list => list.filter(b=>+b.dataset.p===project)
const answer = () => answers.find(b=>+b.dataset.p===project && +b.dataset.n===activeProject().active)
const cloud = $('.nodes')
const order = $('[data-sheet="shop-order"]')
let project = 0
let markers = []
let route = []
const shared = $('.shared')
const activeProject = () => model[project]
const artwork = () => $('[name=kv]:checked + span').textContent
const amount = () => $('[data-c=D6]',order).dataset.display
const cost = text => text.replace('$312',()=>'$'+amount())
const tell = text => { $('#changes').textContent=text }

function inspect(i, persistent=false) {
  if(!markers[i])return
  const p = activeProject(), label=p.threads[i]
  const lane = p.asks.findIndex(a=>a.route.some(([name])=>name===label))
  const other = p.asks[lane]?.route.find(([name])=>name===label)
  $('#inspected').textContent = label
  $('#context').textContent = cost(other?.[p.done[lane]?2:1] || p.lines[label] || p.name+' / Thread '+(i+1)+' of '+markers.length)
  $$('.tracer').forEach(line=>line.classList.toggle('tracing',line.dataset.source===label))
  $('.lit',cloud)?.classList.remove('lit')
  markers[i].classList.add('lit')
  if(persistent){
    $('button[tabindex="0"]',cloud)?.setAttribute('tabindex','-1')
    markers[i].tabIndex=0
    p.inspected=i
    tell(label+'. '+$('#context').textContent)
  }
}

function constellation(p) {
  markers=p.threads.map((name,i)=>{
    const b=document.createElement('button')
    b.className=p.lines[name]?'named':''
    b.setAttribute('aria-label',name)
    b.tabIndex=-1
    b.onclick=()=>inspect(i,true)
    b.onpointerenter=e=>{if(e.pointerType==='mouse') inspect(i)}
    b.onfocus=()=>inspect(i,true)
    b.onkeydown=e=>{
      const stride=Math.round(cloud.clientWidth/b.getBoundingClientRect().width)
      const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-stride,ArrowDown:stride,Home:-i,End:markers.length-1-i}[e.key]
      if(offset!==undefined){
        e.preventDefault()
        markers[Math.min(markers.length-1,Math.max(0,i+offset))].focus({preventScroll:true})
      }
    }
    return b
  })
  cloud.replaceChildren(...markers)
  cloud.onpointerleave=()=>inspect(markers.findIndex(m=>m.tabIndex===0))
}

function connect() {
  const centre=b=>[b.offsetLeft+b.offsetWidth/2,b.offsetTop+b.offsetHeight/2]
  const wire=$('#wires')
  wire.replaceChildren()
  // The threads a decision reaches hold it together: each is joined to the other two, and none of them comes first.
  const at=route.map(i=>centre(markers[i]))
  const held=document.createElementNS(ns,'path')
  held.setAttribute('d',at.map(([x,y],i)=>{
    const [nx,ny]=at[(i+1)%at.length]
    return 'M'+x+' '+y+'Q'+((x+nx)/2)+' '+((y+ny)/2-26)+' '+nx+' '+ny
  }).join(''))
  held.classList.add('held')
  wire.append(held)
  // Every named conversation can reference another part of the project.
  for(const [title,detail] of Object.entries(activeProject().lines)){
    const first=markers[activeProject().threads.indexOf(title)]
    const related=markers[activeProject().threads.findIndex(t=>detail.includes(t))]
    if(!first||!related||first===related)continue
    const trace=document.createElementNS(ns,'path')
    const [x1,y1]=centre(first),[x2,y2]=centre(related)
    trace.setAttribute('d','M'+x1+' '+y1+'Q'+((x1+x2)/2-14)+' '+((y1+y2)/2-32)+' '+x2+' '+y2)
    trace.classList.add('tracer')
    trace.classList.toggle('tracing',title===$('#inspected').textContent)
    trace.dataset.source=title
    wire.append(trace)
  }
}
new ResizeObserver(connect).observe(cloud)

const prompts=[
  ['Send to 38 investors?', 'Renew cover for a year?'],
  ['Release to everyone?', 'Email 12,400 customers?'],
  ['Use this route?', 'Send to 12 creators?'],
  ['Submit the revised paper?', 'File with the funder?'],
  ['Publish the collection?', 'Pay for these supplies?'],
  ['Confirm this menu?', 'Book flights and hotel?']
]
function describe(){
  const p=activeProject(), i=p.active, a=p.asks[i], done=p.done[i]
  let detail=cost(a.detail[+done])
  if(project===2 && i===0) detail=artwork()+' / '+(done?'Print ads and video updated':'3 visual routes')
  $('#detail').textContent=detail
  $('#decision').textContent=done?a.route[0][2]:prompts[project][i]
  const btn=answer()
  btn.textContent=done?'Undo':a.act
  btn.classList.toggle('signal',!done)
  const bad=$$('.sample:not([hidden]) .sg input').some(el=>el.getAttribute('aria-invalid')==='true')
  btn.disabled=!done && (bad || (project===4 && i===1 && !(Number(amount())>0)))
  if(btn.disabled)$('#detail').textContent='Check the sheet before continuing.'
}

function display(ripple=false) {
  const p=activeProject(), index=p.active, ask=p.asks[index], done=p.done[index]
  $('#project').textContent=p.name
  $('#threadCount').textContent=p.threads.length+' threads'
  $('#count').textContent=p.done.filter(d=>!d).length
  askButtons.forEach(b=>{b.hidden=+b.dataset.p!==project})
  answers.forEach(b=>{b.hidden=b!==answer()})
  mine(askButtons).forEach((b,i)=>{
    b.setAttribute('aria-pressed',i===index)
    b.textContent=p.asks[i].route[0][0]
    b.classList.toggle('done',p.done[i])
    b.setAttribute('aria-label',b.textContent+(p.done[i]?', completed':', awaiting decision'))
  })
  $$('.sample').forEach(el=>{el.hidden=el.id!=='doc'+project+'-'+index})
  const doc=$('.sample:not([hidden])')
  $$('.sh input',doc).forEach(input=>{input.readOnly=done})
  $$('.kv input',doc).forEach(input=>{input.disabled=done})
  describe()
  route=ask.route.map(([name])=>p.threads.indexOf(name))
  markers.forEach((b,i)=>b.classList.toggle('point',route.includes(i)))
  $('.chain').replaceChildren(...ask.route.map(([label,before,after],i)=>{
    const row=document.createElement('li')
    const b=document.createElement('b')
    b.textContent=label
    const status=document.createElement('span')
    status.textContent=cost(done?after:before)
    if(project===2 && index===0 && done){
      status.textContent=[artwork()+' approved for the campaign',artwork()+' ready in three print sizes','Each video opens on '+artwork()][i]
    }
    row.append(b,status)
    return row
  }))
  const saved=p.inspected
  inspect(!ripple && saved!=null?saved:route[0],true)
  connect()
  rest()
  shared.classList.remove('sent')
  if(ripple){
    animate($('#count'),'selected')
    // Every thread it reaches has it in the same instant, and the whole field turns with them.
    if(done)animate(shared,'sent')
    tell($('#decision').textContent+'. '+$('#detail').textContent+'. '+$('#count').textContent+' Asks remaining. '+$('.chain').innerText)
    if(matchMedia('(max-width:900px)').matches){
      $('.chain').scrollIntoView({block:'center',behavior:reduced.matches?'instant':'smooth'})
    }
  }else animate(doc,'selected')
}
function switchProject(i){
  project=i
  picks.forEach((b,j)=>b.setAttribute('aria-pressed',i===j))
  constellation(activeProject())
  display()
  scope.selectedIndex=i
  dial()
}
picks.forEach((b,i)=>b.onclick=()=>switchProject(i))
// The other Ask opens on its own first thread: the thread looked at under the last Ask is let go.
askButtons.forEach(b=>b.onclick=()=>{const p=activeProject(); p.active=+b.dataset.n; p.inspected=null; display()})
answers.forEach(b=>b.onclick=()=>{
  const p=activeProject()
  p.done[p.active]=!p.done[p.active]
  display(true)
})
$$('[name=kv]').forEach(input=>input.onchange=describe)
let felt=0
$$('.sh').forEach(el=>el.addEventListener('sheet',()=>{
  describe()
  if(el===order) {
    $('.chain li span').textContent=cost(activeProject().asks[1].route[0][1])
    inspect(route[0])
  }
  // The threads it reaches feel a change as it is typed, all at once. A run of keys is one change.
  rest()
  if(Date.now()-felt>900){felt=Date.now();animate(shared,'sync')}
}))

// Left alone, the field goes round the threads that have something to say, one at a time: each is busy with its own work.
// A hand or a keyboard on it ends the round at once; it starts again a while after they have gone.
let turn=-1, resting=0, watched=false
function rest(){ resting=Date.now()+9000 }
new IntersectionObserver(seen=>{watched=seen[0].isIntersecting},{threshold:.3}).observe(shared)
for(const e of ['pointerdown','pointermove','focusin','keydown'])shared.addEventListener(e,rest,{passive:true})
setInterval(()=>{
  if(reduced.matches||!watched||document.hidden||Date.now()<resting||shared.contains(document.activeElement))return
  const named=markers.map((m,i)=>m.classList.contains('named')?i:-1).filter(i=>i>=0)
  if(!named.length)return
  turn=(turn+1)%named.length
  inspect(named[turn])
  animate($('.inspector'),'selected')
},2800)
switchProject(0)
resting=Date.now()+3500

}catch(e){setTimeout(()=>{throw e})}
})();
(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// film.js
// The film. "See it in action" is a link to the file; here it opens the film in the page instead, in a <dialog>:
// the browser keeps the focus inside it, closes it on Escape and gives the focus back to the link afterwards.
// The picture grows from the link that was pressed, plays with its sound (the press allows it) and stops loading when the room is left.
{
  const link=$('[data-film]'),room=$('#film');
  if(link&&room&&typeof room.showModal==='function'){
    const root=document.documentElement,frame=$('.film-frame',room),mould=$('template',room),press=$('.film-go',room);
    // The second the film's own Download button is drawn, and stays until the end.
    const DRAWN=66.4;
    const still=matchMedia('(prefers-reduced-motion: reduce)');
    let video=null,file='',at=0,leaving=false,go=null;
    // Built on the first opening. From then on the same player is kept, with where it was left.
    const build=()=>{
      if(video)return;
      frame.prepend(mould.content.cloneNode(true));
      video=$('video',frame);file=video.getAttribute('src');
      for(const e of ['timeupdate','seeked','ended','emptied'])video.addEventListener(e,()=>{press.hidden=!(video.currentTime>=DRAWN)});
      video.addEventListener('loadedmetadata',()=>{if(at>0&&at<video.duration-1)video.currentTime=at});
    };
    // The poster is fetched as soon as the link is pointed at, so the room opens on a picture.
    let warmed=false;
    const warm=()=>{if(warmed)return;warmed=true;const v=mould.content.querySelector('video');if(v)new Image().src=v.getAttribute('poster')};
    for(const e of ['pointerenter','focus','touchstart'])link.addEventListener(e,warm,{passive:true});

    const open=()=>{
      if(room.open)return;
      build();
      if(!video.getAttribute('src'))video.src=file;
      press.hidden=true;leaving=false;go=null;
      room.showModal();
      // The room a scrollbar took is kept while the page is held still, so the page under the film does not shift.
      const bar=innerWidth-root.clientWidth;
      root.classList.add('film-open');
      if(bar>0)document.body.style.paddingRight=bar+'px';
      // Where the picture grows from: the centre of the link, measured in the frame's own box.
      // The last opening's origin is let go first, so the shrunken frame is measured about its centre each time and the origin never drifts.
      frame.style.transformOrigin='';
      const a=link.getBoundingClientRect(),w=frame.offsetWidth,h=frame.offsetHeight,b=frame.getBoundingClientRect();
      const x=b.left+b.width/2-w/2,y=b.top+b.height/2-h/2;
      frame.style.transformOrigin=(a.left+a.width/2-x)+'px '+(a.top+a.height/2-y)+'px';
      requestAnimationFrame(()=>requestAnimationFrame(()=>room.classList.add('in')));
      // Asked for inside the press itself, so it may start with sound. If the browser still says no, the player's own button is there.
      const playing=video.play();
      if(playing)playing.catch(()=>{});
    };
    const shut=()=>{
      if(leaving||!room.open)return;
      leaving=true;
      if(video){at=video.ended?0:video.currentTime;video.pause()}
      if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
      room.classList.remove('in');
      if(still.matches)room.close();else setTimeout(()=>room.close(),250);
    };
    // However the room is left, the film stops loading, and the page takes its scroll back.
    room.addEventListener('close',()=>{
      leaving=false;root.classList.remove('film-open');document.body.style.paddingRight='';room.classList.remove('in');press.hidden=true;
      if(video){video.pause();video.removeAttribute('src');video.load()}
      // Leaving for the download: the browser has just put the focus back on the link in the hero, so the download takes it after that.
      const to=go&&document.getElementById(go);go=null;
      // The first control that is drawn takes it: the field to send the link first, where there is one, then the download or any link.
      if(to)requestAnimationFrame(()=>{
        const first=[...to.querySelectorAll('.ml-in'),...to.querySelectorAll('.os.dose,a,button')].find(el=>el.offsetParent!==null);
        if(first)first.focus({preventScroll:true});
      });
    });
    link.addEventListener('click',e=>{
      // A press that asks for a new tab or a download keeps the link's own meaning.
      if(e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
      e.preventDefault();open();
    });
    room.addEventListener('cancel',e=>{e.preventDefault();shut()});
    // Only a press that starts and ends on the room around the picture leaves it: a drag out of the frame does not.
    let downOnBackdrop=false;
    room.addEventListener('pointerdown',e=>{downOnBackdrop=e.target===room});
    room.addEventListener('click',e=>{
      const t=e.target;
      if((t===room&&downOnBackdrop)||t.closest('[data-film-x]')){shut();return}
      const next=t.closest('[data-film-go]');
      if(next){
        e.preventDefault();go=next.getAttribute('href').slice(1);at=0;
        // The page is taken to the download while the room still hides it, so the room opens onto it: a cut, not a journey down the page.
        const to=document.getElementById(go);
        if(to)to.scrollIntoView({behavior:'instant'});
        shut();
      }
    });
    // A player's usual keys, wherever the focus is in the room: K or Space to play and pause, the arrows to move five seconds, M for the sound, F for the whole screen.
    // The player keeps the keys it answers itself (Space and the arrows, when the focus is on it), and a button keeps Space and Enter.
    room.addEventListener('keydown',e=>{
      if(!video||e.metaKey||e.ctrlKey||e.altKey)return;
      const k=e.key.toLowerCase(),own=e.target===video,onButton=e.target.closest('a,button');
      if((k===' '||k==='enter')&&onButton)return;
      if(k==='k'||(k===' '&&!own)){e.preventDefault();if(video.paused)video.play().catch(()=>{});else video.pause()}
      else if((k==='arrowright'||k==='arrowleft')&&!own){e.preventDefault();video.currentTime=Math.max(0,Math.min(video.duration||0,video.currentTime+(k==='arrowright'?5:-5)))}
      else if(k==='m'&&!own){e.preventDefault();video.muted=!video.muted}
      else if(k==='f'&&!own&&video.requestFullscreen){e.preventDefault();if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});else video.requestFullscreen().catch(()=>{})}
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
    // Everything as the page is written: every message there, nothing mid-way.
    const settle=(ph,to)=>{
      const run=runs.get(ph);if(run)run.live=false;
      for(const el of late(ph)){el.hidden=false;el.classList.remove('tx-one')}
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
// The download for this machine is the filled one; it is written as macOS, so only Linux moves it.
// A phone or a tablet cannot run Pill: there the link to send yourself (.ml-box) is shown at any width. The page says the same by width alone, without this.
{
  const ua=navigator.userAgent,pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const phone=/iPhone|iPad|iPod|Android/i.test(ua)||(/Mac/i.test(pf)&&navigator.maxTouchPoints>1);
  const os=phone?'':/Mac/i.test(pf)?'mac':/Linux|X11/i.test(pf)?'linux':'';
  document.documentElement.classList.add(phone?'is-phone':os?'is-desk':'is-other');
  if(os==='linux')for(const a of $$('#download .os[data-os]'))a.classList.toggle('dose',a.dataset.os==='linux');
}

}catch(e){setTimeout(()=>{throw e})}
})();
(function(){'use strict';
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
try{
// send-link.js
// The phone's first step (.ml-box, in the hero and the download field): email yourself the download link, or share it, or copy it.
// The address goes once to POST /a/send-link (workers/site-analytics, src/email.ts), which sends it through Resend and keeps nothing of it.
// Where the visitor came from is read from the tab's attribution (sessionStorage pill_attr, analytics.js), as every other count is.
{
  const LINK='https://pill.dev/#download';
  const canShare=typeof navigator.share==='function',shareText=canShare?'Share link':'Copy link';
  // Set a button's words and leave its icon: the words are its <span> where it has one.
  const label=(b,t)=>{const s=b.querySelector('span');(s||b).textContent=t};
  const attr=()=>{try{const a=JSON.parse(sessionStorage.getItem('pill_attr')||'null');return a&&typeof a==='object'?a:{}}catch{return {}}};
  // The same names analytics.js sends, so the Worker counts a sent link the way it counts the rest.
  const ua=navigator.userAgent||'',pf=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
  const os=/iPhone|iPad|iPod/.test(ua)||(/Mac/.test(pf)&&navigator.maxTouchPoints>1)?'ios':/Android/.test(ua)?'android':/Win/.test(pf)?'windows':/Mac/.test(pf)?'mac':/Linux|X11|CrOS|Chrome OS/.test(pf)||/CrOS/.test(ua)?'linux':'other';
  const theme=()=>{const t=document.documentElement.getAttribute('data-theme');return t==='dark'||t==='light'?t:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'};
  const viewport=()=>{const x=innerWidth||0;return !x?'unknown':x<640?'phone':x<1024?'tablet':'desktop'};
  // A plain check before anything is sent: one @, no spaces, a dot in the domain. The Worker checks it properly.
  const valid=e=>e.length<=254&&/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(e);
  const BAD='Enter a valid email address.',FALLBACK='Could not send right now. Try Copy link instead.';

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
      const copied=()=>{label(share,'Link copied');say('Link copied. Paste it on your computer.','ok');clearTimeout(back);
        back=setTimeout(()=>{label(share,shareText);if(msg.dataset.state==='ok'&&/^Link copied/.test(msg.textContent))say('')},2500)};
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
      // Anything else (403, 413, another 400, 5xx, no answer) gets the fallback, naming the button this phone shows.
      const bad=status===400&&error===BAD;
      if(bad)invalid(true);
      say((bad||(status===429&&error)?error:FALLBACK).replace('Copy link',shareText),'err');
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
