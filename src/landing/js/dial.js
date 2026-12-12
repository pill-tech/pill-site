// The dial. The range input is the control and the pill follows it: drag the seam, or tap a kind of work to flip it.
// The pill fills with red as kinds of work are let go (--n, dial.css): empty when everything waits, full when everything runs.
{
  const dial=$('.dial'),inp=$('#dial-in'),say=$('#dial-say b');
  if(dial&&inp&&say){
    const caps=$('.caps',dial),cells=$$('.c',dial),wide=matchMedia('(min-width:1200px)');
    const SAY=['Everything waits for your yes.','Routine tasks run on their own.','Routine tasks and visuals run on their own.','Only messages and money wait for you.','Only money waits for you.','Everything runs on its own.'];
    let n=+dial.dataset.n||0,down=null,demo=null;
    // The picture and the control change together, so what is read out is always what is shown.
    // The sentence above the pill opens with "At this setting," and carries on with the same words the control reads out.
    const show=v=>{
      n=v;dial.dataset.n=v;dial.style.setProperty('--n',v);
      cells.forEach((c,i)=>c.classList.toggle('run',i<v));
      inp.value=v;inp.setAttribute('aria-valuetext',SAY[v]);
      say.textContent=SAY[v][0].toLowerCase()+SAY[v].slice(1);say.classList.remove('tick');void say.offsetWidth;say.classList.add('tick');
    };
    const set=v=>{
      v=clamp(Math.round(v),0,cells.length);
      inp.value=v;
      if(v===n)return;
      show(v);dial.classList.add('used');
    };

    // As the pill is first seen it does what the sentence above it says: it is empty at first, with everything waiting,
    // then it fills, one kind of work at a time, up to the setting the page is written with. A hand on the dial ends that at once
    // and keeps what is showing. With reduced motion, or when the page opens on the dial, it is simply at that setting.
    // It is only set back to "everything waits" while it waits just out of sight (motion.js says when), so a page
    // that is captured whole, or jumped to, shows the setting it is written with.
    const home=n;
    const stop=()=>{if(demo===null)return;clearTimeout(demo);demo=null;dial.classList.add('ready')};
    if(!RM&&home>0&&'IntersectionObserver' in window&&dial.getBoundingClientRect().top>innerHeight){
      demo=0;
      dial.addEventListener('arm',()=>{if(demo===0)show(0)});
      dial.addEventListener('disarm',()=>{if(demo===0)show(home)});
      const step=()=>{if(n<home){show(n+1);demo=setTimeout(step,600)}else stop()};
      seen(caps,()=>{if(demo!==null)demo=setTimeout(step,300)},Math.min(.6,.7*innerHeight/caps.offsetHeight));
    }else dial.classList.add('ready');

    inp.hidden=false;
    inp.addEventListener('input',()=>{stop();set(+inp.value)});
    // Reached by keyboard while it still waits out of sight, it is at the setting the page is written with, not set back.
    inp.addEventListener('focus',()=>{const held=demo===0;stop();if(held&&n!==home)show(home)});

    // Where along the pill the pointer is, 0 to 1: across it on a wide screen, down it on a narrow one.
    const along=e=>{const r=caps.getBoundingClientRect();return wide.matches?(e.clientX-r.left)/r.width:(e.clientY-r.top)/r.height};
    dial.addEventListener('pointerdown',e=>{
      if(e.button||e.target===inp)return;
      stop();
      const grip=!!e.target.closest('.grip');
      down={id:e.pointerId,x:e.clientX,y:e.clientY,drag:grip,cell:cells.indexOf(e.target.closest('.c')),from:n};
      if(grip)dial.classList.add('drag');
      try{dial.setPointerCapture(e.pointerId)}catch(_){}
    });
    dial.addEventListener('pointermove',e=>{
      if(!down||e.pointerId!==down.id)return;
      if(!down.drag){
        // On a narrow touch screen a finger moving down the pill is scrolling the page: only the handle drags there.
        if(e.pointerType==='touch'&&!wide.matches)return;
        if(Math.hypot(e.clientX-down.x,e.clientY-down.y)<8)return;
        down.drag=true;dial.classList.add('drag');
      }
      set(along(e)*cells.length);
    });
    const end=e=>{
      if(!down||e.pointerId!==down.id)return;
      // A tap flips that kind of work, and takes with it whatever the order says must follow.
      if(e.type==='pointerup'&&!down.drag&&down.cell>=0)set(down.cell<n?down.cell:down.cell+1);
      // A hand that moved the setting commits it, as a keyboard does: one change event, which is what the page's counter reads (data-demo-change).
      if(n!==down.from)inp.dispatchEvent(new Event('change',{bubbles:true}));
      // The control keeps the focus, so the arrow keys carry on from where the hand left it. No ring for a hand: that is for the keyboard.
      if(e.type==='pointerup'){dial.classList.add('ptr');inp.focus({preventScroll:true})}
      down=null;dial.classList.remove('drag');
    };
    dial.addEventListener('pointerup',end);
    dial.addEventListener('pointercancel',end);
    const keys=()=>dial.classList.remove('ptr');
    inp.addEventListener('keydown',keys);
    inp.addEventListener('blur',keys);
  }
}
