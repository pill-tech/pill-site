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
