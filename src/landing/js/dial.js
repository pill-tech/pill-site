// The dial. The range input is the control and the pill follows it: drag the seam, or tap a kind of work to flip it.
// The pill fills with red as kinds of work are let go (--n, dial.css): empty when everything waits, full when everything runs.
// An example of a project's rules, not a switch that grants anything: paying, above all, stays with the card's own policy at every setting.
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
    ['Check the renewal against last year. Pay only if the card policy allows it.','“Pay the $4,800 renewal?” waits for you.']]],
  [3,[
    ['Crash reports sorted and dependencies updated overnight.','“Update the dependencies?” waits for you.'],
    ['Nine help-center screenshots retaken for release 4.2.','Each screenshot waits for your review.'],
    ['A customer reports a bug at 3 a.m. The fix is live by 3:40.','The fix is ready, and waits for your yes.'],
    ['The launch email reaches 12,400 customers on the hour.','The launch email waits as a draft for you to send.'],
    ['Check the hosting bill against last month. Pay only if the card policy allows it.','“Pay the hosting bill?” waits for you.']]],
  [2,[
    ['Call sheets, permits and file names kept in order.','“Send tomorrow’s call sheet?” waits for you.'],
    ['Three routes for the key visual, set in every ad size.','Each route waits for your review.'],
    ['The landing page goes up the hour the film does.','The landing page is ready, and waits for your yes.'],
    ['12 creator briefs go out as each contract is signed.','Each brief waits as a draft for you to send.'],
    ['Check the music fee against the budget. Pay only if the card policy allows it.','“Pay the music fee?” waits for you.']]],
  [1,[
    ['412 nights of sleep data cleaned and backed up.','“Clean 412 nights of data?” waits for you.'],
    ['Figure 2 redrawn with the whole range on its axis.','Each figure waits for your review.'],
    ['The code and data are published with the paper.','The package is ready, and waits for your yes.'],
    ['Co-authors get the new draft the day it changes.','Each email waits as a draft for you to send.'],
    ['Check 140 participants against the list. Pay only if the card policy allows it.','“Pay 140 participants?” waits for you.']]],
  [3,[
    ['Stock counted and shipping labels printed by nine.','“Print today’s shipping labels?” waits for you.'],
    ['All 18 autumn pieces shot, cropped and sized.','Each product photo waits for your review.'],
    ['The autumn collection goes live as the photos land.','The collection is ready, and waits for your yes.'],
    ['Restock dates go to every customer who asked.','Each reply waits as a draft for you to send.'],
    ['Check the clay order against stock. Pay only if the card policy allows it.','“Pay $312 for clay and glaze?” waits for you.']]],
  [1,[
    ['Replies tallied and the seating plan kept in step.','“Update the seating plan?” waits for you.'],
    ['Menu cards and place cards set in your colors.','Each card waits for your review.'],
    ['The website shows the new hotel rooms the same day.','The update is ready, and waits for your yes.'],
    ['Every supplier hears the final count of 94.','Each message waits as a draft for you to send.'],
    ['Check three deposits against the budget. Pay only if the card policy allows it.','“Pay the three deposits?” waits for you.']]],
]
const SAY=['Everything waits for your yes.','Routine tasks run on their own.','Routine tasks and visuals run on their own.','Only messages and money wait for you.','Only money waits for you.','Routine work proceeds within your rules and permissions.']
const dialSay=$('#dial-say b')
let dialN=+dialBox.dataset.n||0, dialOf=-1, demo=null, travel=0
// The picture and the control change together, so what is read out is always what is shown.
// The sentence over the pill opens with "Example project rules:" and carries on with the same words the control reads out.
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
