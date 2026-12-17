/* Direct vector layout for fresh TDOC sections. Dependencies: PDFLib + fontkit UMD. */
(function(root) {
  'use strict';
  const mm=72/25.4, W=210*mm,H=297*mm,L=20*mm,R=W-15*mm, TOP=H-22*mm, B=20*mm;
  function href(src,base) {
    if(!src)return null;
    try {const u=new URL(src,base);return /^https?:$/.test(u.protocol)?u.href:null;}catch{return null;}
  }
  // Quartz currently ships HTML-only KaTeX. Fractions are stored denominator first.
  function math(el) {
    if(el.nodeType===3)return el.data.replace(/\u200b/g,'');
    if(el.nodeType!==1||el.matches('svg,.katex-mathml,.vlist-s'))return '';
    const children=()=>[...el.childNodes].map(math).join('');
    if(el.matches('.mfrac')) {
      const list=el.querySelector('.vlist');
      if(list?.children.length>=3)return '('+math(list.lastElementChild)+')/('+math(list.firstElementChild)+')';
    }
    if(el.matches('.sqrt'))return '√('+children()+')';
    if(el.matches('.msupsub'))return (el.querySelector('.vlist-t2')?'_':'^')+'{'+children()+'}';
    if(el.matches('.mrel,.mbin'))return ' '+children()+' ';
    return children();
  }
  function inline(el,base,style={},out=[]) {
    if(el.nodeType===3){out.push({...style,text:el.data.replace(/\s+/g,' ')});return out;}
    if(el.nodeType!==1||el.matches('script,style,button,svg,iframe,object,template'))return out;
    const s={...style};
    if(el.matches('b,strong,th'))s.bold=true;
    if(el.matches('em,i'))s.italic=true;
    if(el.matches('a'))s.url=href(el.getAttribute('href'),base);
    if(el.matches('sub,sup'))s.shift=el.matches('sub')?-1:1;
    if(el.matches('br'))out.push({...s,text:'\n'});
    else if(el.matches('.katex,math')) {
      const tx=el.querySelector('annotation')?.textContent || math(el);
      const re=/([_^])(?:\{([^{}]*)\}|([^\s{}]))/gu;
      let i=0;
      for(const m of tx.matchAll(re)) {
        out.push({...s,text:tx.slice(i,m.index),italic:true},{...s,text:m[2]??m[3],shift:m[1]==='_'?-1:1});
        i=m.index+m[0].length;
      }
      out.push({...s,text:tx.slice(i),italic:true});
    }else for(const ch of el.childNodes)inline(ch,base,s,out);
    return out;
  }
  async function imageData(url,doc) {
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),16000);
    let bm;
    try {
      const res=await fetch(url,{mode:'cors',credentials:'omit',signal:ctrl.signal});
      if(!res.ok)throw Error(res.status);
      const blob=await res.blob();
      if(blob.size>25000000)throw Error('size');
      // Only downsample source images, never rasterize document text or tables.
      if(typeof createImageBitmap==='function')bm=await createImageBitmap(blob);
      if(bm && (bm.width>1600 || bm.height>2350 || blob.size>330000 || !/^image\/(png|jpeg)/i.test(blob.type))) {
        const canvas=document.createElement('canvas'),scale=Math.min(1,1600/bm.width,2350/bm.height);
        canvas.width=Math.max(1,Math.round(bm.width*scale));canvas.height=Math.max(1,Math.round(bm.height*scale));
        const ctx=canvas.getContext('2d',{alpha:false});
        ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.imageSmoothingQuality='high';ctx.drawImage(bm,0,0,canvas.width,canvas.height);
        const jpg=await new Promise(r=>canvas.toBlob(r,'image/jpeg',0.92));
        return await doc.embedJpg(await jpg.arrayBuffer());
      }
      const buf=await blob.arrayBuffer();
      return await (new Uint8Array(buf)[0]===137?doc.embedPng(buf):doc.embedJpg(buf));
    } catch {return null;}
    finally{clearTimeout(timer);bm?.close();}
  }
  async function renderFragment(fragment,{pageTitle='',breadcrumbs=[],chunkTitle='',baseUrl='https://semsig13-tech.github.io/TDOC/',fonts}={}) {
    const {PDFDocument,rgb,PDFName,PDFString}=root.PDFLib;
    const node=typeof fragment==='string'?new DOMParser().parseFromString(fragment,'text/html').body:fragment;
    const doc=await PDFDocument.create();
    doc.registerFontkit(root.fontkit);
    const green=rgb(15/255,122/255,79/255),ink=rgb(.12,.19,.19),muted=rgb(.27,.36,.33),
      pale=rgb(.87,.935,.9),rule=rgb(.65,.75,.71),shade=rgb(.956,.977,.965),white=rgb(1,1,1);
    const faces={},widths=new Map();
    for(const f of ['regular','bold','italic','boldItalic']) {
      if(!fonts?.[f]){faces[f]=f==='boldItalic'?faces.bold:faces.regular;continue;}
      // fontkit subsetting can produce incomplete Cyrillic outlines in some PDF readers.
      const font=await doc.embedFont(fonts[f],{subset:false});
      faces[f]={font,allowed:new Set(font.getCharacterSet()),name:f};
    }
    const images=new Map(),src=el=>href(el.getAttribute('src'),baseUrl);
    const pending=[...new Set([...node.querySelectorAll('img')].map(src).filter(Boolean))];
    await Promise.all(Array.from({length:Math.min(4,pending.length)},async()=>{
      while(pending.length){const url=pending.shift();images.set(url,await imageData(url,doc));}
    }));
    let page,y;
    function next(){page=doc.addPage([W,H]);y=TOP;}
    function ensure(h){if(y-h<B && y<TOP-.5)next();}
    next();
    function width(face,str,size) {
      const k=face.name+':'+str;
      if(!widths.has(k))widths.set(k,face.font.widthOfTextAtSize(str,1));
      return widths.get(k)*size;
    }
    function lines(runs,max,size) {
      max=Math.max(max,8);
      const result=[];let row=[],x=0,space=false;
      function flush(){result.push({row,width:x});row=[];x=0;space=false;}
      for(const run of runs) {
        const face=faces[run.bold?(run.italic?'boldItalic':'bold'):(run.italic?'italic':'regular')];
        const em=size*(run.shift?.76:1);
        const clean=[...run.text].map(c=>{
          if(c==='\n'||face.allowed.has(c.codePointAt(0)))return c;
          return ({'→':'->','←':'<-','≥':'>=','≤':'<=','∉':'not in','∈':'in','−':'-','√':'sqrt','∣':'|','⋅':'·','∗':'*',
            'φ':'phi','ϕ':'phi','‑':'-','▼':'[вниз]','▲':'[вверх]','◀':'[влево]','▶':'[вправо]','∘':'°','∙':'·','\u200b':''})[c]??' ';
        }).join('');
        function append(t) {
          const w=width(face,t,em);
          row.push({text:t,x,w,face,em,shift:(run.shift||0)*size*.21,url:run.url});
          x+=w;
        }
        for(const word of clean.split(/(\n|[^\S\n]+)/u)){
          if(!word)continue;
          if(word==='\n'){flush();continue;}
          if(!word.trim()){space=true;continue;}
          const w=width(face,word,em),gap=space&&x?width(face,' ',em):0;
          if(x && x+w+gap>max)flush();
          else if(gap)x+=gap;
          space=false;
          if(w<=max)append(word);
          else for(const c of word){if(x&&x+width(face,c,em)>max)flush();append(c);}
        }
      }
      if(row.length)flush();
      return result;
    }
    function link(x,top,w,h,url) {
      if(!url||!w)return;
      const ann=doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[x,top-h,x+w,top],Border:[0,0,0],
        A:{Type:'Action',S:'URI',URI:PDFString.of(url)}});
      page.node.addAnnot(doc.context.register(ann));
    }
    function rect(x,top,w,h,color,borderWidth=0) {
      page.drawRectangle({x,y:top-h,width:w,height:h,color,borderColor:rule,borderWidth});
    }
    function paint(line,x,top,size,color=ink) {
      let active=null;
      function end(){if(active)link(active.x,top,active.end-active.x,size*1.25,active.url);}
      for(const r of line.row){
        if(r.url!==active?.url){end();active=r.url?{x:x+r.x,url:r.url}:null;}
        if(active)active.end=x+r.x+r.w;
        page.drawText(r.text,{x:x+r.x,y:top-size+r.shift,font:r.face.font,size:r.em,color:r.url?green:color});
      }
      end();
    }
    const runs=e=>inline(e,baseUrl);
    const literal=(text,style={})=>[{text:String(text||''),...style}];
    function para(rs,{x=L,right=R,size=10.8,color=ink,lead=size*1.31,before=0,after=4,keep=0,quote=false,bullet=''}={}){
      const ls=lines(rs,right-x,size);if(!ls.length)return;
      ensure(Math.min(ls.length,keep?ls.length:2)*lead+before+keep);
      if(y<TOP)y-=before;
      for(let i=0;i<ls.length;i++){
        if(ls.length-i===2 && ls.length>2)ensure(2*lead);
        ensure(lead);
        if(quote){rect(x-8,y,right-x+12,lead,shade);rect(x-8,y,2,lead,green);}
        if(!i&&bullet){
          const mark=lines(literal(bullet,{bold:true}),38,size)[0];
          if(mark)paint(mark,x-mark.width-5,y,size,green);
        }
        paint(ls[i],x,y,size,color);y-=lead;
      }
      y-=after;
    }
    function pic(img,w,h) {
      const im=images.get(src(img));
      if(!im)return {w:Math.min(185,w),h:29,url:src(img)};
      const scale=Math.min(.77,w/im.width,h/im.height);
      return {im,w:im.width*scale,h:im.height*scale,url:src(img)};
    }
    function paintPic(p,x,top) {
      if(p.im)page.drawImage(p.im,{x,y:top-p.h,width:p.w,height:p.h});
      else {
        rect(x,top,p.w,p.h,shade,.45);
        const label=p.w>100?'Рисунок недоступен':'Н/д';
        const line=lines(literal(label),Math.max(8,p.w-8),8)[0];if(line)paint(line,x+4,top-8,8,muted);
        link(x,top,p.w,p.h,p.url);
      }
    }
    function figures(imgs,caps,x,right) {
      const cw=(right-x)/imgs.length;
      const cols=imgs.map((el,i)=>{
        const cap=lines((caps[i]||[]).map(r=>({...r,italic:true})),cw-10,9.5);
        return {cap,p:pic(el,cw-6,Math.max(80,Math.min(520,TOP-B-16-cap.length*12)))};
      });
      const h=Math.max(...cols.map(c=>c.p.h)),ch=Math.max(...cols.map(c=>c.cap.length*12));
      ensure(h+ch+9);y-=3;
      cols.forEach(({p},i)=>paintPic(p,x+i*cw+(cw-p.w)/2,y));
      y-=h+4;
      for(let j=0;j<ch/12;j++){
        ensure(12);
        cols.forEach(({cap},i)=>{if(cap[j])paint(cap[j],x+i*cw+(cw-cap[j].width)/2,y,9.5,muted);});y-=12;
      }
      y-=7;
    }
    function table(t,x,right) {
      const rows=[...t.rows];if(!rows.length)return;
      const heads=[...rows[0].cells];
      if(heads.length && heads.every(c=>c.querySelector('img')&&!c.textContent.trim()) && rows.slice(1).every(r=>!r.querySelector('img'))) {
        figures(heads.map(c=>c.querySelector('img')),heads.map((_,i)=>rows.slice(1).flatMap(r=>r.cells[i]?[...runs(r.cells[i]),{text:'\n'}]:[])),x,right);
        return;
      }
      const n=Math.max(...rows.map(row=>[...row.cells].reduce((a,c)=>a+c.colSpan,0)));
      if(!n)return;
      const fs=n>=9?8:n>=5?8.6:9.4,pad=n>=8?2:3.5,lh=fs*1.26;
      const weights=Array.from({length:n},(_,i)=>{
        if(n>=9)return i===0?.41:i===n-2?1.46:1;
        let m=0;
        for(const r of rows){
          const c=r.cells[i];if(c)m=Math.max(m,c.querySelector('img')?45:c.textContent.trim().length);
        }
        return Math.max(.62,Math.min(2,Math.sqrt(m/18)));
      });
      const sum=weights.reduce((a,b)=>a+b,0);
      const widths=weights.map(w=>(right-x)*w/sum);
      function layout(row) {
        let i=0,dx=x;
        const cells=[...row.cells].map(c=>{
          const w=widths.slice(i,i+c.colSpan).reduce((a,b)=>a+b,0);
          const text=lines(runs(c),w-2*pad,fs);
          const img=c.querySelector('img');
          const p=img?pic(img,w-2*pad,145):null;
          const ret={x:dx,w,text,p};dx+=w;i+=c.colSpan;return ret;
        });
        const ph=Math.max(0,...cells.map(c=>c.p?.h||0));
        const count=Math.max(ph?0:1,...cells.map(c=>c.text.length));
        return {cells,count,ph,h:ph+count*lh+2*pad};
      }
      const data=rows.map(layout);
      const header=rows[0].querySelector('th')&&!rows[0].querySelector('img')&&data[0].h<170?data[0]:null;
      function draw(row,offset,amount,bg) {
        const ph=offset?0:row.ph,h=amount*lh+ph+2*pad;
        for(const c of row.cells) {
          rect(c.x,y,c.w,h,bg,.4);
          if(!offset&&c.p)paintPic(c.p,c.x+(c.w-c.p.w)/2,y-pad);
          c.text.slice(offset,offset+amount).forEach((line,j)=>{
            const inset=n>=9?(c.w-line.width)/2:pad;
            paint(line,c.x+inset,y-pad-ph-j*lh,fs,bg===pale?green:ink);
          });
        }y-=h;
      }
      const repeat=()=>{if(header)draw(header,0,header.count,pale);};
      const hh=header?.h||0;
      ensure(hh+Math.min(data[header?1:0]?.h||0,TOP-B-hh)+3);
      if(y<TOP)y-=2;repeat();
      for(let i=header?1:0;i<data.length;i++){
        const row=data[i];
        if(y-row.h<B&&y<TOP-hh-.5){next();repeat();}
        let offset=0;
        do {
          const available=y-B-2*pad-(offset?0:row.ph);
          const amount=Math.min(row.count-offset,Math.max(1,Math.floor(available/lh)));
          draw(row,offset,amount,i%2?white:shade);
          offset+=amount;
          if(offset<row.count){next();repeat();}
        } while(offset<row.count);
      }
      y-=7;
    }
    const first=node.firstElementChild?.matches('section,article')?node.firstElementChild.firstElementChild:node.firstElementChild;
    const h0=first?.matches('h1,h2,h3,h4,h5,h6')?first:null;
    const hLevel=h0?Number(h0.tagName[1]):1;
    const crumb=[...(Array.isArray(breadcrumbs)?breadcrumbs:[breadcrumbs]),pageTitle].filter(Boolean).join('  /  ');
    if(crumb){para(literal(crumb),{size:10,color:muted,after:6});rect(L,y,R-L,1.1,green);y-=6;}
    const title=chunkTitle||h0?.textContent||node.dataset?.title;
    if(title)para(literal(title,{bold:true}),{size:17,color:green,lead:20,after:6,keep:28});
    function walk(parent,x=L,right=R,quote=false,bullet='') {
      let buf=[];
      function flush() {
        if(buf.some(r=>r.text.trim())){
          para(buf,{x,right,quote,bullet,after:quote?0:4});bullet='';
        }buf=[];
      }
      for(const el of parent.childNodes) {
        if(el===h0)continue;
        if(el.nodeType===3){inline(el,baseUrl,{},buf);continue;}
        if(el.nodeType!==1)continue;
        const t=el.tagName;
        if(/^H[1-6]$/.test(t)){
          flush();
          const fs=[16,14,12.5,11.5,11,11][Math.max(0,Number(t[1])-hLevel)];
          para(runs(el).map(r=>({...r,bold:true})),{x,right,size:fs,color:green,before:7,after:4,keep:30});
        }else if(t==='TABLE'){flush();table(el,x,right);}
        else if(t==='IMG'){flush();figures([el],[],x,right);}
        else if(t==='FIGURE'&&el.querySelector('img')){
          flush();figures([el.querySelector('img')],[runs(el)],x,right);
        }else if(t==='BLOCKQUOTE'){
          flush();y-=4;walk(el,x+10,right-6,true);y-=7;
        }else if(t==='OL'||t==='UL') {
          flush();let n=Number(el.getAttribute('start')||1);
          for(const li of el.children){
            if(li.tagName!=='LI')continue;
            if(li.hasAttribute('value'))n=Number(li.getAttribute('value'));
            walk(li,Math.min(x+19,right-90),right,quote,t==='OL'?(n++)+'.':'•');
          }
        }else if(el.matches('div,p,main,section,article,pre,details,summary,header,aside')||el.querySelector('img,table')) {
          flush();walk(el,x,right,quote,bullet);bullet='';
        }else inline(el,baseUrl,{},buf);
      }
      flush();
    }
    walk(node);
    return doc.save();
  }
  root.renderFragment=renderFragment;
})(globalThis);
