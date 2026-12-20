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
// The home page's demos (Astra Round 3), sharing one scope with workbook.js and projects.js; $ and $$ come from the build. The bar's theme and menu are top.js.
function animate(element, name) {
  element.classList.remove(name);
  void element.offsetWidth;
  element.classList.add(name);
}
const apps = [...document.querySelectorAll('.apps button')];
for (const app of apps) {
  app.onclick = () => {
    for (const other of apps) other.setAttribute('aria-pressed', String(other === app));
    $('#example').textContent = app.dataset.example;
    animate($('#example'), 'selected');
  };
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

const scope = $('#scope')
const permissions = [...document.querySelectorAll('.permissions button')]
const policy = Array.from(scope.options).map(() => [true,true,false,false,false])
const selected = () => policy[scope.selectedIndex]
const dialIn = $('#dial-in')
// A move by the arc, the buttons or the toggles is a new value of the dial, counted as a keyboard change on #dial-in is.
const moved = () => { dial(); dialIn.dispatchEvent(new Event('change')) }
function dial() {
  const settings = selected()
  const count = settings.filter(Boolean).length
  $('.fill').setAttribute('stroke-dasharray',count*20+' 100')
  $('#free').textContent = count+' / 5'
  const angle = Math.PI * count / 5
  $('#knob').setAttribute('cx',150 - Math.cos(angle)*132)
  $('#knob').setAttribute('cy',150 - Math.sin(angle)*132)
  const more = $('#more'), less = $('#less')
  const focus = document.activeElement
  more.disabled = count===5
  less.disabled = count===0
  // Keep keyboard users on the dial when they reach either stop.
  if (focus===more && more.disabled) less.focus({preventScroll:true})
  if (focus===less && less.disabled) more.focus({preventScroll:true})
  dialIn.value = count
  dialIn.setAttribute('aria-valuetext', count+' of 5 run on their own')
  $('#policy').textContent = (5-count)+(count===4?' category needs':' categories need')+' approval'
  permissions.forEach((btn,i)=>{
    btn.setAttribute('aria-pressed',settings[i])
    btn.querySelector('span').textContent = settings[i]?'On its own':'In Inbox'
  })
}
permissions.forEach((btn,i)=>btn.onclick=()=>{
  selected()[i]=!selected()[i]
  moved()
})
$('#more').onclick=()=>{ selected()[selected().indexOf(false)]=true; moved() }
$('#less').onclick=()=>{ selected()[selected().lastIndexOf(true)]=false; moved() }
dialIn.oninput=()=>{ const level=+dialIn.value; selected().forEach((_,i)=>{selected()[i]=i<level}); dial() }
scope.onchange=dial

dial()
// Draw moving particles on the same 3D curves as the two static renders.
const ns='http://www.w3.org/2000/svg'
const {sin,cos,PI}=Math
function orbit(j,f){
  const a=f*2*PI,b=j*2*PI
  const p=a+.17*sin(3*a+2*b)+.11*cos(2*a-3*b)
  const r=222+66*cos(2*p+3*b)+23*sin(3*p-b)+18*sin(p+2*b)
  const z=102*sin(2*p+3*b)+25*cos(3*p-b)
  const x=r*cos(p+.42*sin(b)),y=r*sin(p+.42*sin(b))*cos(.38)-z*sin(.38)
  return [440+x*.84+y*.55,400+y*.84-x*.55]
}
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const field=$('.field')
const particles=Array.from({length:54},(_,i)=>{
  const dot=document.createElementNS(ns,'circle')
  dot.setAttribute('r',i%4===0?3.8:2.5)
  dot.setAttribute('fill',i%3?'currentColor':'#ff4019')
  $('#swarm').append(dot)
  return dot
})
let frame
function pulse(){
  cancelAnimationFrame(frame)
  if(reduced.matches)return
  const start=performance.now()
  function draw(now){
    const t=Math.max(0,Math.min(1,(now-start)/3600))
    if(t===1||reduced.matches){$('#swarm').setAttribute('opacity','0');return}
    $('#swarm').setAttribute('opacity',Math.min(1,10*t,(1-t)*8))
    particles.forEach((dot,i)=>{
      const [x,y]=orbit(i/54,i*.381966+t*(.4+i%5*.05))
      dot.setAttribute('cx',x)
      dot.setAttribute('cy',y)
    })
    frame=requestAnimationFrame(draw)
  }
  frame=requestAnimationFrame(draw)
}
field.addEventListener('pointerenter',pulse)
pulse()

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
choose('#mind .choices button','.scenes article')
choose('#outcomes .choices button','.plans article')
choose('#files button','.book > *')
choose('[data-file]','#doc0-0 .dv-file')

// Drag on the arc or use the adjacent buttons. Categories can be changed separately.
const arc=$('.gauge svg')
function rotate(e) {
  const r=arc.getBoundingClientRect()
  const x=e.clientX-r.x-r.width/2, y=r.y+r.height*.9375-e.clientY
  if(Math.hypot(x,y)<r.width*.275)return
  const level=Math.round(5*Math.atan2(Math.max(0,y),-x)/Math.PI)
  selected().forEach((_,i)=>{selected()[i]=i<level})
  dial()
}
// A drag is one new value of the dial, counted once when it ends, and only if it moved the level (a tap in the centre moves nothing).
let dragFrom=null
const dialLevel=()=>selected().filter(Boolean).length
arc.onpointerdown=e=>{arc.setPointerCapture(e.pointerId);dragFrom=dialLevel();rotate(e)}
arc.onpointermove=e=>{if(arc.hasPointerCapture(e.pointerId))rotate(e)}
arc.onpointerup=()=>{if(dragFrom!==null&&dialLevel()!==dragFrom)dialIn.dispatchEvent(new Event('change'));dragFrom=null}
arc.onpointercancel=()=>{dragFrom=null}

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
    const ins=$$('.sg input',root),raw={},by={},at=$('.fx-a',root),bar=$('.fx-in',root);let cur=ins[0],was='',memo={};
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
      for(const b of $$(`[data-bind^="${root.dataset.sheet}!"]`))b.textContent=fmt(val(b.dataset.bind.split('!')[1]),b.dataset.f);
    };
    const pick=n=>{cur=n;at.textContent=n.dataset.c;if(document.activeElement!==bar)bar.value=raw[n.dataset.c]};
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
    show();pick(cur);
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
  const path = route.map(i=>{
    const b=markers[i]
    return [b.offsetLeft+b.offsetWidth/2,b.offsetTop+b.offsetHeight/2]
  })
  const wire=$('#wires')
  wire.replaceChildren()
  const line=document.createElementNS(ns,'path')
  const coords=path.slice(1).map(([x,y],i)=>{
    const [px,py]=path[i]
    const middle=(x+px)/2
    return 'C'+middle+' '+(py-28)+' '+middle+' '+(y+28)+' '+x+' '+y
  })
  line.setAttribute('d','M'+path[0]+coords.join(' '))
  line.setAttribute('pathLength',1)
  wire.append(line,line.cloneNode())
  // Every named conversation can reference another part of the project.
  for(const [title,detail] of Object.entries(activeProject().lines)){
    const first=markers[activeProject().threads.indexOf(title)]
    const related=markers[activeProject().threads.findIndex(t=>detail.includes(t))]
    if(!first||!related||first===related)continue
    const trace=document.createElementNS(ns,'path')
    const [x1,y1,x2,y2]=[first.offsetLeft+first.offsetWidth/2,first.offsetTop+first.offsetHeight/2,related.offsetLeft+related.offsetWidth/2,related.offsetTop+related.offsetHeight/2]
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
  if(!ripple && saved==null){
    p.inspected=null
    $('#inspected').textContent='Explore the threads'
    $('#context').textContent='Select a capsule to see the work inside.'
  }
  connect()
  const shared=$('.shared')
  shared.classList.remove('sent')
  if(ripple){
    animate($('#count'),'selected')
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
askButtons.forEach(b=>b.onclick=()=>{activeProject().active=+b.dataset.n; display()})
answers.forEach(b=>b.onclick=()=>{
  const p=activeProject()
  p.done[p.active]=!p.done[p.active]
  display(true)
})
$$('[name=kv]').forEach(input=>input.onchange=describe)
$$('.sh').forEach(el=>el.addEventListener('sheet',()=>{
  describe()
  if(el===order) {
    $('.chain li span').textContent=cost(activeProject().asks[1].route[0][1])
    inspect(route[0])
  }
}))
switchProject(0)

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
