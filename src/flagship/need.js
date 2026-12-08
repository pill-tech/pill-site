// Needs you. The card in front is the oldest decision; the rest wait behind it.
function seat(){
  const top=W.asks[0];
  W.asks.forEach((a,i)=>{if(!a.el)return;a.el.classList.toggle('back',i>0);a.el.inert=i>0;a.el.style.zIndex=9-i});
  $('#asks').classList.toggle('has',!!top);
  $('#need-n').textContent=W.asks.length||'';
  if(top&&top.el)$('#pal').style.bottom=top.el.offsetHeight-7+'px';
}
function hop(){
  anim($('#pal'),[{transform:'translateY(0) rotate(0deg)'},{transform:'translateY(-12px) rotate(-7deg)',offset:.42},{transform:'translateY(0) rotate(0deg)'}],
    {duration:540,easing:'cubic-bezier(.34,1.56,.64,1)'});
}
ui.askIn=(a,from)=>{
  const c=el('div','ask',`<p class="ask-t">${esc(a.title)}</p><p class="ask-s">${esc(a.sub)}</p><button class="btn sm" type="button" data-ask="${a.id}">${esc(a.act)}</button>`);
  if(a.thumb){a.thumb.classList.add('ask-p');c.prepend(a.thumb)}
  a.el=c;$('#asks').append(c);seat();
  const land=()=>{
    c.style.visibility='';
    if(W.asks[0]===a){anim(c,[{opacity:0,transform:'translateY(10px) scale(.97)'},{opacity:1,transform:'none'}],{duration:420,easing:E.expo});hop()}
    else anim(c,[{opacity:0},{}],300);
  };
  const r=rect(from),to=box(c);
  if(r&&r.width&&to.width&&!RM){
    c.style.visibility='hidden';
    fly(a.chip||el('span','chip',esc(a.title)),r,to,{dur:720,o1:.3,...a.fly}).then(land);
  }else land();
  $('#live').textContent=`Needs you: ${a.title}. ${a.sub}.`;
};
ui.askOut=a=>{
  const c=a.el;a.el=null;
  if(!c)return;
  c.inert=true;
  const gone=()=>c.remove(),an=anim(c,[{opacity:1,transform:'none'},{opacity:0,transform:'scale(.94)'}],{duration:220,easing:E.exit,fill:'forwards'});
  an?an.finished.then(gone,gone):gone();
  seat();
};
ui.askText=(a,text)=>{if(!a||!a.el)return;a.sub=text;swapText(a.el.querySelector('.ask-s'),text);seat()};
