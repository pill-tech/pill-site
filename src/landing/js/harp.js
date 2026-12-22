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
