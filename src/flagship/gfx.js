// The launch picture. Each feature has a small drawing made of a few plain shapes in Chiffchaff's three colours.
// A shape: kind.colour[.corner], then left, top, width, height in percent of the drawing, then how it arrives.
const ART={
  thread:'bu.p.l,0,4,78,24 ba.p,9,28,5,50,gy,.5 ba.p,9,45,13,5,gx,.5 ba.p,9,73,13,5,gx,.5 bu.s.l,24,36,76,22,sl bu.s.l,24,64,58,22,sl',
  seal:'bu.g.l,0,2,72,28 do.p,10,11,9,9 do.p,25,11,9,9 do.p,40,11,9,9 bu.g.r,28,36,72,28 do.s,40,45,9,9 do.s,55,45,9,9 do.s,70,45,9,9 ri.p,40,66,20,24,dr sq.p,33,79,34,21',
  apps:'bu.g.l,0,8,100,84 sq.p,12,20,34,27 sq.p,54,20,34,27 sq.p,12,53,34,27 sq.s,54,53,34,27',
  stream:'bu.g.l,0,12,100,76 ba.p,12,27,72,9,gx ba.p,12,45,56,9,gx ba.s,12,63,30,9,gx ba.s,46,60,5,15',
  wave:'ba.s,0,36,7,28,up ba.s,11,22,7,56,up ba.s,22,8,7,84,up ba.s,33,28,7,44,up ba.s,44,40,7,20,up ba.p,58,28,42,9,gx ba.p,58,46,42,9,gx ba.p,58,64,26,9,gx',
  clock:'ri.p,8,8,84,84 ba.p,47,22,6,31,ro ba.s,47,47,27,6,gx do.s,45,45,10,10',
  poll:'ba.g,0,10,100,20 ba.s,0,10,74,20,gx ba.g,0,40,100,20 ba.p,0,40,46,20,gx ba.g,0,70,100,20 ba.p,0,70,24,20,gx',
  fade:'bu.p.l,0,4,74,25 bu.p.l,0,37,58,25,pop,.5 bu.p.l,0,70,66,25,pop,.2 ri.s,80,5,20,20',
  grid:'sq.g,0,8,30,38 sq.g,35,8,30,38 sq.g,70,8,30,38 sq.g,0,54,30,38 sq.s,35,54,30,38 sq.g,70,54,30,38',
  call:'do.g,0,8,30,30 do.g,35,8,30,30 do.s,70,8,30,30 do.g,0,54,30,30 do.g,35,54,30,30 do.g,70,54,30,30',
  pair:'sq.p,0,14,34,72 ba.l,6,26,22,7 ba.l,6,39,14,7 sq.g,44,24,56,42 ba.p,51,34,30,7,gx ba.p,51,47,18,7,gx ba.g,39,70,66,7',
  tap:'bu.g.l,0,6,88,42 ba.p,10,19,54,8 ba.p,10,33,34,8 ba.p,6,58,26,18 ba.s,36,58,26,18 ba.g,66,58,26,18'
};
// How a shape arrives: first frame, time, curve, and where it grows from.
const ENTER={
  pop:[{opacity:0,transform:'scale(.6)'},460,E.expo],
  sl:[{opacity:0,transform:'translateX(-22%)'},520,E.expo],
  dr:[{opacity:0,transform:'translateY(-46%)'},420,E.out],
  gx:[{transform:'scaleX(0)'},640,E.inout,'0 50%'],
  gy:[{transform:'scaleY(0)'},520,E.out,'50% 0'],
  up:[{transform:'scaleY(.1)'},480,E.expo,'50% 50%'],
  ro:[{transform:'rotate(-150deg)'},900,E.inout,'50% 92%']
};
// One markup at any size: the card, the two sizes, the thumbnail on the decision.
// Small copies show the headline as bars, the way a thumbnail would.
function gfx(f,cls=''){
  const mini=/mini/.test(cls);
  const lines=f.head.split('<br>').map(t=>mini?`<span class="ln"><i style="--w:${t.length}"></i></span>`:`<span class="ln"><i>${t}</i></span>`).join('');
  const art=ART[f.k].split(' ').map(s=>{
    const [c,x,y,w,h,k,o]=s.split(',');
    return `<i class="${c.replaceAll('.',' ')}" data-k="${k||'pop'}" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%${o?`;opacity:${o}`:''}"></i>`;
  }).join('');
  const g=el('div','gfx '+cls,`<div class="g-mark"><i class="mk"></i><b>Chiffchaff</b></div><div class="g-art">${art}</div><p class="g-head">${lines}</p>`);
  g.style.setProperty('--n',Math.max(...f.head.split('<br>').map(t=>t.length)));
  if(mini)g.setAttribute('aria-hidden','true');
  else{g.setAttribute('role','img');g.setAttribute('aria-label','Picture for the post: '+f.head.replace('<br>',' '))}
  return g;
}
// The picture is made in front of you, a layer at a time. Each step returns how long it takes.
const layers=g=>['.g-mark','.g-art','.g-head'].map(s=>$(s,g));
function gfxBlank(g){g.style.visibility='hidden';layers(g).forEach(n=>n.style.visibility='hidden')}
function gfxGround(g){
  g.style.visibility='';
  if(RM)anim(g,[{opacity:0},{opacity:1}],200);
  else g.animate([{clipPath:'inset(0 0 100% 0 round 8px)'},{clipPath:'inset(0 0 0 0 round 8px)'}],{duration:1100,easing:'ease-in-out'});
  return RM?200:1100;
}
function gfxArt(g){
  const art=$('.g-art',g),kids=[...art.children];
  art.style.visibility='';
  anim(art,[{transform:'scale(1.12)'},{transform:'none'}],{duration:1500,easing:E.soft});
  kids.forEach((n,i)=>{
    const [from,duration,easing,origin]=ENTER[n.dataset.k];
    if(origin)n.style.transformOrigin=origin;
    anim(n,[from,{}],{duration,easing,delay:i*70,fill:'backwards'});
  });
  return RM?200:(kids.length-1)*70+600;
}
function gfxHead(g){
  const h=$('.g-head',g);
  h.style.visibility='';
  $$('.ln i',h).forEach((n,i)=>anim(n,[{transform:'translateY(108%)'},{transform:'none'}],{duration:640,easing:E.expo,delay:i*90,fill:'backwards'}));
  if(RM)anim(h,[{opacity:0},{opacity:1}],200);
  return RM?200:560;
}
function gfxMark(g){
  const m=$('.g-mark',g);
  m.style.visibility='';
  anim(m,[{opacity:0,transform:'translateY(-30%)'},{opacity:1,transform:'none'}],360);
  return 300;
}
