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
