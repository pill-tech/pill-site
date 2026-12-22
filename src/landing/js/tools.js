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
