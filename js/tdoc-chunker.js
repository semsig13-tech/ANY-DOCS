/* Browser and Node (via pipeline/build_baseline.mjs in Chromium). No live HTML is inserted into the UI. */
(function (root) {
  'use strict';
  function hash(value) {
    const text = String(value ?? '');
    let a = 0x811c9dc5, b = 0x9e3779b9;
    for (let i=0;i<text.length;i++) {
      const n = text.charCodeAt(i);
      a = Math.imul(a ^ n, 16777619);
      b = Math.imul(b ^ n, 0x5bd1e995);
      b ^= b >>> 13;
    }
    return [a,b].map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');
  }
  const clean = s=>s.replace(/\s+/gu,' ').trim();
  function assets(section) {
    const images=[...section.querySelectorAll('img')].map(el=>
      (el.getAttribute('src')||'').replace(/%[0-9a-f]{2}/gi,x=>x.toUpperCase()));
    const formulas=[...section.querySelectorAll('.katex,math')].filter(el=>!el.parentElement.closest('.katex,math')).map(el=>{
      const tex=el.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
      if(tex)return clean(tex).normalize('NFC');
      // Preserve grouping: plain text alone conflates x² with x₂ and a/b with ab.
      // This release of Quartz has no MathML: use semantic KaTeX spans as fallback.
      const source=el.querySelector('math,.katex-mathml')||el.querySelector('.katex-html')||el;
      function value(n) {
        if(n.nodeType===3)return clean(n.data.replace(/[\u200b\ufeff]/g,''));
        if(n.nodeType!==1||n.matches('svg,annotation,.vlist-s'))return '';
        const str=[...n.childNodes].map(value).join('');
        if(!str)return '';
        const role=n.localName==='span'?
          (n.matches('.msupsub')?(n.querySelector('.vlist-t2')?'sub':'sup'):
          n.matches('.mfrac')?'frac':n.matches('.sqrt')?'sqrt':''):n.localName;
        return role?'['+role+':'+str+']':str;
      }
      return value(source).normalize('NFC');
    });
    return {assetsHash:hash(JSON.stringify([images,formulas])),nImg:images.length,nFormula:formulas.length};
  }
  function extract(node,heading=false) {
    if (node.nodeType===3) return clean(node.data);
    const parts=[];
    function walk(el) {
      if (el.nodeType===3) {if(el.data.trim())parts.push(el.data.trim());return;}
      if (el.nodeType!==1 || el.matches('.katex-html,.katex-mathml annotation')) return;
      el.childNodes.forEach(walk);
    }
    walk(node);
    return heading?parts.join(' '):clean(parts.join(' '));
  }
  function parse(html,baseUrl) {
    const doc = typeof html==='string'?new DOMParser().parseFromString(html,'text/html'):html;
    const article=doc.querySelector('article') || doc.querySelector('.markdown-preview-view');
    if (!article) throw new Error('Не найдена статья TDOC');
    const main=article.querySelector('.markdown-preview-view')||article;
    main.querySelectorAll('a[role=anchor],button.clipboard-button,script,style,iframe,object,embed,link').forEach(e=>e.remove());
    for (const el of main.querySelectorAll('*')) {
      for (const k of el.getAttributeNames()) if (/^on|^srcset$|^srcdoc$/i.test(k)) el.removeAttribute(k);
      for (const k of ['href','src']) if(el.hasAttribute(k)) {
        try {
          const u=new URL(el.getAttribute(k),baseUrl || 'https://semsig13-tech.github.io/TDOC/');
          if(u.protocol==='https:'||u.protocol==='http:')el.setAttribute(k,u.href);
          else el.removeAttribute(k);
        } catch {el.removeAttribute(k);}
      }
    }
    const kids=[...main.childNodes].filter(e=>e.nodeType===1 || (e.nodeType===3 && e.data.trim()));
    function level(el){return /^H[1-6]$/.test(el.nodeName)?Number(el.nodeName[1]):0;}
    const levels=kids.map(level).filter(Boolean);
    const split=[...new Set(levels)].sort().find(l=>levels.filter(n=>n===l).length>=2) || Math.max(0,...levels);
    const result=[];
    let title='Общие сведения',anchor='',nodes=[];
    function push(last=false){
      if(!nodes.length)return;
      const text=nodes.map(n=>extract(n)).filter(Boolean).join('\n');
      if(!last && !text && !anchor && !nodes.some(n=>n.querySelector?.('img')))return;
      const element=doc.createElement('section');
      element.className='tdoc-chunk'; element.dataset.title=title;
      element.append(...nodes);
      result.push({index:result.length+1,title,anchor,text,hash:hash(text),...assets(element),element});
    }
    for (const el of kids) {
      if(level(el) && level(el)<=split) {
        push();nodes=[];
        title=extract(el,true);anchor=el.id||'';
      }
      nodes.push(el);
    }
    push(true);
    return result;
  }
  root.TDOCChunker=Object.freeze({parse,hash});
})(globalThis);
