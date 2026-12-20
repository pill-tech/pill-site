// The catalogue: a tool shows what a thread can do with it. The last place is the tool that is not there yet:
// its example is the one message that adds it, typed out, and what comes of it.
{
  const apps=$$('.apps button'),example=$('#example'),plug=$('#plug'),ask=$('#plug-ask');
  const words=ask.textContent;
  let typing=0;
  const write=()=>{
    clearInterval(typing);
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
      setTimeout(()=>{plug.classList.remove('typing');plug.classList.add('done')},320);
    },24);
  };
  for(const app of apps){
    app.onclick=()=>{
      const own=app.classList.contains('own');
      for(const other of apps)other.setAttribute('aria-pressed',String(other===app));
      example.hidden=own;plug.hidden=!own;
      if(own)write();
      else{clearInterval(typing);example.textContent=app.dataset.example;animate(example,'selected')}
    };
  }
}
