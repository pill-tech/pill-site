// A spreadsheet that works, for the two deliverables of the hero that are one (hero-open.css draws it; hero.js opens it).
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
      for(const n of ins)if(n!==document.activeElement)n.value=fmt(val(n.dataset.c),n.dataset.f);
      for(const b of $$(`[data-bind^="${root.dataset.sheet}!"]`))b.textContent=fmt(val(b.dataset.bind.split('!')[1]),b.dataset.f);
    };
    const pick=n=>{cur=n;at.textContent=n.dataset.c;if(document.activeElement!==bar)bar.value=raw[n.dataset.c]};
    // A cell shows what it really holds while it has the focus. What it held then (was) is what Escape goes back to.
    root.addEventListener('focusin',e=>{
      const n=e.target;
      if(n.dataset.c){pick(n);n.value=raw[n.dataset.c];n.select()}
      if(n.dataset.c||n===bar)was=raw[cur.dataset.c];
    });
    root.addEventListener('focusout',e=>{if(e.target.dataset.c)setTimeout(show)});
    root.addEventListener('input',e=>{
      const n=e.target;
      if(n===bar)raw[cur.dataset.c]=bar.value;else if(n.dataset.c){raw[n.dataset.c]=n.value;bar.value=n.value}else return;
      show();root.dispatchEvent(new CustomEvent('sheet',{bubbles:true}));
    });
    root.addEventListener('keydown',e=>{
      const n=e.target,c=cur.dataset.c;
      // Escape first takes back what was being typed. Only with nothing to take back does it reach the sheet this lies in, and close it.
      if(e.key==='Escape'){
        if((n===bar||n===cur)&&raw[c]!==was){e.preventDefault();raw[c]=bar.value=was;if(n===cur){n.value=was;n.select()}show()}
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
