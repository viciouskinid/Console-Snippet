/* Siphon: records fetch/XHR calls on the current page and replays them from an in-page playground.
   Paste into the DevTools Console. Run it again (or call __siphon.open()) to reopen the playground. */
(()=>{
if(window.__siphon){window.__siphon.open();return}
const eps=new Map(),pool={},log=[];let cur=null,total=0,uid=0,isOpen=false,loading=false;
const SKIP=/^(host|content-length|cookie|user-agent|referer|origin|connection|accept-encoding|sec-.*|:.*|priority|upgrade-insecure-requests)$/i;
let tt=null;try{if(window.trustedTypes)tt=trustedTypes.createPolicy('siphon',{createHTML:x=>x})}catch(e){}
const H=s=>tt?tt.createHTML(s):s;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const S=(o,k)=>(o[k]??=new Set());
const show=v=>typeof v==='string'?v:JSON.stringify(v);
const last=s=>[...s].pop()??'';
const obsFor=(n,s)=>new Set([...(s||[]),...(pool[n]||[])]);
const pretty=t=>{try{return JSON.stringify(JSON.parse(t),null,2)}catch{return t}};
const isId=s=>/^\d+$/.test(s)||/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)||/^[0-9a-f]{16,}$/i.test(s);

function flat(o,key,d=0){
  if(d>4||o==null)return;
  if(Array.isArray(o))return o.slice(0,5).forEach(x=>flat(x,key,d+1));
  if(typeof o==='object')return Object.entries(o).forEach(([k,v])=>flat(v,k,d+1));
  if(key)S(pool,key).add(String(o));
}
function add(r){
  if(!(r.status>=200&&r.status<300)&&!r.replay)return;
  r.t??=Date.now();r.ts??=r.t;
  let u;try{u=new URL(r.url)}catch{return}
  if(!/^https?:$/.test(u.protocol))return;
  const names=[],vals=[];
  const tpl=u.pathname.split('/').map(p=>{
    if(!isId(p))return p;
    const n='id'+(names.length?names.length+1:'');names.push(n);vals.push(decodeURIComponent(p));return '{'+n+'}';
  }).join('/');
  const method=(r.method||'GET').toUpperCase(),key=method+' '+u.origin+tpl;
  let e=eps.get(key);
  if(!e){e={key,method,origin:u.origin,tpl,names,n:0,q:{},p:names.map(()=>new Set()),b:{},types:{},headers:{},raw:null,sample:null,calls:[],sel:null};eps.set(key,e)}
  if(!r.replay){e.n++;total++}
  vals.forEach((v,i)=>{e.p[i].add(v);S(pool,names[i]).add(v)});
  u.searchParams.forEach((v,k)=>{S(e.q,k).add(v);S(pool,k).add(v)});
  Object.entries(r.reqHeaders||{}).forEach(([k,v])=>{if(!SKIP.test(k))e.headers[k.toLowerCase()]=v});
  let j=null;
  if(r.reqBody){
    try{j=JSON.parse(r.reqBody)}catch{}
    if(j&&typeof j==='object'&&!Array.isArray(j))Object.entries(j).forEach(([k,v])=>{S(e.b,k).add(show(v));e.types[k]=typeof v==='string'?'s':'j';S(pool,k).add(show(v))});
    else e.raw=r.reqBody;
  }
  const res=r.resBody||'';
  try{flat(JSON.parse(res))}catch{}
  if(!r.replay||!e.sample)e.sample={status:r.status,body:res};
  const jo=j&&typeof j==='object'&&!Array.isArray(j)?j:null;
  e.calls.push({t:r.t,ts:r.ts,replay:!!r.replay,status:r.status,pairs:[...u.searchParams],pv:vals,body:jo,raw:jo?null:(r.reqBody||null),headers:Object.fromEntries(Object.entries(r.reqHeaders||{}).filter(([k])=>!SKIP.test(k)).map(([k,v])=>[k.toLowerCase(),v])),res});
  if(e.calls.length>100){e.calls.shift();if(e.sel>0)e.sel--}
  log.push(r);if(log.length>2000)log.shift();
  pill();
  if(isOpen&&!loading){renderList();if(cur===e&&R.querySelector('#hist'))R.querySelector('#hist').innerHTML=H(histHTML())}
}

/* ---- capture ---- */
const F=window.fetch.bind(window);
window.fetch=async function(i,o){
  let meta=null;
  try{
    const isR=i instanceof Request;
    const h={};new Headers((o&&o.headers)||(isR?i.headers:undefined)).forEach((v,k)=>h[k]=v);
    let bp=Promise.resolve(o&&typeof o.body==='string'?o.body:null);
    if(isR&&!(o&&o.body))bp=i.clone().text().catch(()=>null);
    meta={ts:Date.now(),url:new URL(isR?i.url:String(i),location.href).href,method:((o&&o.method)||(isR&&i.method)||'GET').toUpperCase(),reqHeaders:h,bp};
  }catch(e){}
  const res=await F(i,o);
  if(meta)res.clone().text().then(async t=>add({...meta,status:res.status,reqBody:await meta.bp,resBody:t})).catch(()=>{});
  return res;
};
const X=XMLHttpRequest.prototype,xo=X.open,xs=X.send,xh=X.setRequestHeader;
X.open=function(m,u){try{this._c={method:m.toUpperCase(),url:new URL(u,location.href).href,reqHeaders:{}}}catch(e){}return xo.apply(this,arguments)};
X.setRequestHeader=function(k,v){if(this._c)this._c.reqHeaders[k]=v;return xh.apply(this,arguments)};
X.send=function(b){
  if(this._c)this._c.ts=Date.now();
  this.addEventListener('load',()=>{try{if(this._c)add({...this._c,status:this.status,reqBody:typeof b==='string'?b:null,resBody:(this.responseType===''||this.responseType==='text')?this.responseText:''})}catch(e){}});
  return xs.apply(this,arguments);
};
/* ---- UI ---- */
const host=document.createElement('div');
host.style.cssText='position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647';
const R=host.attachShadow({mode:'open'});
const sheet=new CSSStyleSheet();
sheet.replaceSync(`
:host{all:initial}
*{box-sizing:border-box}
#app{--bg:#f7f6f3;--pn:#fff;--fg:#1d1f23;--mut:#6c7078;--bd:#dcdad4;--ac:#1f4fd8;--ok:#13795b;--er:#b42318;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
@media(prefers-color-scheme:dark){#app{--bg:#141518;--pn:#1c1e22;--fg:#e7e8ea;--mut:#8b9098;--bd:#2c2f35;--ac:#7da2ff;--ok:#4cc9a0;--er:#ff8a80}}
#app{position:fixed;inset:0;display:none;grid-template-columns:320px 1fr;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
#app.open{display:grid}
#pill{position:fixed;right:16px;bottom:16px;font:600 13px system-ui,sans-serif;background:#1f4fd8;color:#fff;border:0;border-radius:20px;padding:8px 14px;cursor:pointer;box-shadow:0 2px 8px #0005}
aside{border-right:1px solid var(--bd);display:flex;flex-direction:column;min-height:0;background:var(--pn)}
.top{padding:12px;border-bottom:1px solid var(--bd);display:grid;gap:8px}
h1{font-size:15px;margin:0;font-weight:650}
input,select,textarea,button{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--bd);border-radius:5px;padding:6px 8px}
input:focus,select:focus,textarea:focus,button:focus-visible{outline:2px solid var(--ac)}
button{cursor:pointer;background:var(--pn)}
button.p{background:var(--ac);color:#fff;border-color:var(--ac);font-weight:600}
.btns{display:flex;gap:6px;flex-wrap:wrap}
#list{overflow:auto;flex:1}
.ep{padding:8px 12px;border-bottom:1px solid var(--bd);cursor:pointer}
.ep:hover,.ep.on{background:var(--bg)}.ep.on{box-shadow:inset 3px 0 var(--ac)}
.m{font:600 11px var(--mono);margin-right:6px}
.GET{color:var(--ok)}.POST{color:var(--ac)}.DELETE{color:var(--er)}.PUT,.PATCH{color:#b7791f}
.path{font:12.5px var(--mono);word-break:break-all}
.sub,.hint{color:var(--mut);font-size:12.5px}
main{padding:20px 24px;min-width:0;overflow:auto}
pre{font:12.5px var(--mono);background:var(--pn);border:1px solid var(--bd);border-radius:6px;padding:10px;overflow:auto;max-height:420px;margin:6px 0;white-space:pre-wrap;word-break:break-word}
.url{display:flex;gap:6px;margin-bottom:6px}.url input{flex:1;font-family:var(--mono)}
fieldset{border:1px solid var(--bd);border-radius:6px;margin:12px 0;padding:8px 12px;background:var(--pn)}
legend{font-weight:600;padding:0 6px;color:var(--mut)}
.r{display:grid;grid-template-columns:20px 140px 1fr;gap:8px;align-items:center;margin:5px 0}
.r label{font:12.5px var(--mono);overflow:hidden;text-overflow:ellipsis}
.r input[type=checkbox]{margin:0}
textarea{width:100%;font:12.5px var(--mono);min-height:70px}
.st{font-weight:650}.st.ok{color:var(--ok)}.st.bad{color:var(--er)}
.tabs{display:flex;gap:4px;margin-top:10px}.tabs button.on{background:var(--ac);color:#fff;border-color:var(--ac)}
.empty{max-width:520px;margin:8vh auto;color:var(--mut)}.empty h2{color:var(--fg);margin:0 0 8px}
.hist{max-height:190px;overflow:auto;margin-top:6px}
.h{display:grid;grid-template-columns:40px 84px 38px 1fr;gap:8px;padding:4px 6px;border-radius:4px;cursor:pointer;font:12.5px var(--mono);word-break:break-all}
.h:hover,.h.on{background:var(--bg)}.h.on{outline:1px solid var(--ac)}.tag{color:var(--ac)}
.ep{display:flex;gap:8px;justify-content:space-between;align-items:flex-start}
.epm{min-width:0;flex:1}.tm{flex:none;font:12px var(--mono);color:var(--mut);text-align:right;padding-top:1px}
.colh{display:flex;justify-content:space-between;padding:4px 12px;font:600 11px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);border-bottom:1px solid var(--bd);position:sticky;top:0;background:var(--pn)}
.box{position:relative}.box pre{padding-top:38px}
.bar{position:absolute;top:12px;right:16px;display:flex;gap:4px}
.bar button{padding:2px 8px;font-size:12px}
`);
R.adoptedStyleSheets=[sheet];
const wrap=document.createElement('div');
wrap.innerHTML=H(`<button id="pill" aria-label="Open Siphon"></button>
<div id="app"><aside><div class="top"><h1>Siphon</h1>
<div class="btns"><button class="p" id="close">Back to page</button><button id="save">Save</button><button id="ladd">Load + add</button><button id="lrep">Load + replace</button><button id="clr">Clear</button><button id="exp">Copy JSON</button><input type="file" id="fl" accept=".json,.har,application/json" hidden></div>
<input id="q" type="search" placeholder="Filter endpoints" aria-label="Filter endpoints"><select id="sort" aria-label="Sort endpoints"><option value="path">Sort: path (A to Z)</option><option value="rcv-desc">Sort: time received, newest</option><option value="rcv-asc">Sort: time received, oldest</option><option value="snt-desc">Sort: time sent, newest</option><option value="snt-asc">Sort: time sent, oldest</option></select><div class="hint" id="stat"></div></div>
<div id="list"></div></aside><main id="main"></main></div>`);
while(wrap.firstChild)R.appendChild(wrap.firstChild);
document.documentElement.appendChild(host);
const $=s=>R.querySelector(s),$$=s=>[...R.querySelectorAll(s)];

function pill(){$('#pill').textContent=`Siphon · ${eps.size} endpoints`}
function renderList(){
  const f=$('#q').value.toLowerCase();
  const sv=$('#sort').value,tf=sv==='path'?null:sv.split('-'),tk=new Map();
  const arr=[...eps.values()].filter(e=>(e.method+e.origin+e.tpl).toLowerCase().includes(f));
  if(tf)arr.forEach(e=>{const v=e.calls.map(c=>(tf[0]==='rcv'?c.t:c.ts)||c.t);tk.set(e,tf[1]==='desc'?Math.max(...v):Math.min(...v))});
  arr.sort((a,b)=>(tf?(tf[1]==='desc'?tk.get(b)-tk.get(a):tk.get(a)-tk.get(b)):0)||(a.origin+a.tpl).localeCompare(b.origin+b.tpl));
  const colh=tf?`<div class="colh"><span>Endpoint</span><span>${tf[0]==='rcv'?'Received':'Sent'}</span></div>`:'';
  $('#list').innerHTML=H(colh+arr.map(e=>`<div class="ep ${cur===e?'on':''}" data-k="${esc(e.key)}" tabindex="0"><div class="epm"><span class="m ${e.method}">${e.method}</span><span class="path">${esc(e.tpl)}</span><div class="sub">${esc(e.origin.replace(/^https?:\/\//,''))} · ${e.n} call${e.n>1?'s':''}</div></div>${tf?`<span class="tm" title="${esc(fullT(tk.get(e)))}">${esc(shortT(tk.get(e)))}</span>`:''}</div>`).join(''));
  $('#stat').textContent=`${eps.size} unique endpoints from ${total} successful calls`;
}
function row(kind,name,val,obs,lock,on=true){
  const dl='dl'+(uid++);
  return `<div class="r" data-k="${kind}" data-n="${esc(name)}"><input type="checkbox" ${on?'checked':''} ${lock?'disabled':''} aria-label="Include ${esc(name)}"><label title="${esc(name)}">${esc(name)}</label><input list="${dl}" value="${esc(val)}"><datalist id="${dl}">${[...obs].slice(0,60).map(o=>`<option value="${esc(o)}">`).join('')}</datalist></div>`;
}
function shortT(ms){const d=new Date(ms),t=d.toLocaleTimeString([],{hour12:false});return d.toDateString()===new Date().toDateString()?t:d.toLocaleDateString([],{month:'short',day:'numeric'})+' '+t}
function fullT(ms){const d=new Date(ms);return d.toLocaleString()+'.'+String(d.getMilliseconds()).padStart(3,'0')}
function download(name,text,type){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:type||'application/json'}));a.download=name;
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
const slug=()=>(cur.method+'-'+cur.tpl).replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').toLowerCase();
function boxHTML(text,name){return `<div class="box" data-name="${esc(name)}"><div class="bar"><button data-bx="copy">Copy</button><button data-bx="dl">Download</button></div><pre>${esc(text)}</pre></div>`}
function boxAct(b){
  const box=b.closest('.box'),text=box.querySelector('pre').textContent,copy=b.dataset.bx==='copy';
  const flash=m=>{b.textContent=m;setTimeout(()=>b.textContent=copy?'Copy':'Download',1400)};
  if(copy)copyText(text).then(()=>flash('Copied'),()=>{flash('Copy failed');console.log(text)});
  else{let ext='txt';try{JSON.parse(text);ext='json'}catch(e){}download(box.dataset.name+'.'+ext,text,ext==='json'?'application/json':'text/plain');flash('Saved')}
}
function histHTML(){
  const e=cur;
  return e.calls.map((c,i)=>{
    const p=[c.pv.join(', '),c.pairs.map(([k,v])=>k+'='+v).join('&'),c.body?Object.entries(c.body).map(([k,v])=>k+':'+show(v)).join(' '):''].filter(Boolean).join(' | ');
    return `<div class="h ${i===e.sel?'on':''}" data-i="${i}" tabindex="0"><span>#${i+1}</span><span>${new Date(c.t).toLocaleTimeString()}</span><span class="st ${c.status<300?'ok':'bad'}">${c.status}</span><span>${c.replay?'<span class="tag">sent</span> ':''}${esc(p.slice(0,90))||'(no params)'}</span></div>`}).reverse().join('');
}
function tab(t){
  $$('.tabs button').forEach(x=>x.classList.toggle('on',x.dataset.t===t));
  if(t==='smp'){const c=cur.calls[cur.sel];out(`<div class="hint">Call #${cur.sel+1} · status ${c.status}</div>${pretty(c.res)?boxHTML(pretty(c.res),'captured-'+slug()+'-call'+(cur.sel+1)):'<span class="hint">(no body captured)</span>'}`)}
  else out(cur.last?boxHTML(cur.last,'response-'+slug()):'<span class="hint">Nothing sent yet.</span>');
}
function renderMain(cap){
  const e=cur;
  if(!e){$('#main').innerHTML=H(`<div class="empty"><h2>${eps.size?'Pick an endpoint':'Nothing captured yet'}</h2><p>${eps.size?'Choose a call from the list to edit its variables and send it again.':'Go back to the page and use it. Every successful fetch and XHR call shows up here.'}</p></div>`);return}
  if(e.sel==null)e.sel=e.calls.length-1;
  const c=e.calls[e.sel],qp=new Map(c.pairs),hh=Object.keys(c.headers).length?c.headers:e.headers;
  const hdr=Object.entries(hh).map(([k,v])=>k+': '+v).join('\n');
  $('#main').innerHTML=H(`
  <div class="url"><select id="mth">${['GET','POST','PUT','PATCH','DELETE'].map(m=>`<option ${m===e.method?'selected':''}>${m}</option>`).join('')}</select><input id="org" value="${esc(e.origin)}" style="max-width:260px;flex:none" aria-label="Origin"><input id="url" readonly aria-label="Request URL"></div>
  <fieldset><legend>History (${e.calls.length})</legend><div class="hint">Click a call to load its parameters and captured response into the form.</div><div class="hist" id="hist">${histHTML()}</div></fieldset>
  ${e.names.length?`<fieldset><legend>Path variables</legend>${e.names.map((n,i)=>row('p',n,c.pv[i]??last(e.p[i]),obsFor(n,e.p[i]),true)).join('')}</fieldset>`:''}
  <fieldset><legend>Query parameters</legend>${Object.keys(e.q).map(k=>row('q',k,qp.has(k)?qp.get(k):last(e.q[k]),obsFor(k,e.q[k]),false,qp.has(k)||!!(e.add&&e.add.has(k)))).join('')||'<span class="hint">None captured</span>'}<div class="btns" style="margin-top:6px"><input id="nq" placeholder="Add parameter name" style="width:180px"><button id="aq">Add</button></div></fieldset>
  ${Object.keys(e.b).length?`<fieldset><legend>JSON body fields</legend>${Object.keys(e.b).map(k=>row('b',k,c.body&&k in c.body?show(c.body[k]):last(e.b[k]),obsFor(k,e.b[k]),false,!!(c.body&&k in c.body))).join('')}</fieldset>`:''}
  ${e.raw!=null?`<fieldset><legend>Raw body</legend><textarea id="raw">${esc(c.raw??e.raw)}</textarea></fieldset>`:''}
  <fieldset><legend>Headers</legend><textarea id="hdr" spellcheck="false">${esc(hdr)}</textarea></fieldset>
  <div class="btns"><button class="p" id="send">Send request</button><button id="curl">Copy as cURL</button></div>
  <div class="tabs"><button class="on" data-t="res">Response</button><button data-t="smp">Captured response</button></div>
  <div id="out"><span class="hint">Nothing sent yet.</span></div>`);
  upUrl();
  if(cap)tab('smp');
}
function spec(){
  const e=cur,g=k=>$$(`.r[data-k=${k}]`);
  let path=e.tpl;
  g('p').forEach(r=>path=path.replace('{'+r.dataset.n+'}',encodeURIComponent(r.children[2].value)));
  const qs=new URLSearchParams();
  g('q').forEach(r=>r.children[0].checked&&qs.append(r.dataset.n,r.children[2].value));
  const url=$('#org').value.replace(/\/$/,'')+path+(qs.toString()?'?'+qs:'');
  let body;
  if(e.raw!=null)body=$('#raw').value;
  else if(g('b').length){
    const o={};g('b').forEach(r=>{if(!r.children[0].checked)return;const v=r.children[2].value;
      o[r.dataset.n]=e.types[r.dataset.n]==='s'?v:(()=>{try{return JSON.parse(v)}catch{return v}})()});
    body=JSON.stringify(o);
  }
  const headers={};
  $('#hdr').value.split('\n').forEach(l=>{const i=l.indexOf(':');if(i>0)headers[l.slice(0,i).trim()]=l.slice(i+1).trim()});
  const method=$('#mth').value;
  if(method==='GET'||method==='HEAD')body=undefined;
  if(body&&e.raw==null&&!Object.keys(headers).some(h=>h.toLowerCase()==='content-type'))headers['content-type']='application/json';
  return{method,url,body,headers};
}
const upUrl=()=>{const el=$('#url');if(el)el.value=spec().url};
const out=h=>{$('#out').innerHTML=H(h)};
async function send(){
  const s=spec();out('<span class="hint">Sending…</span>');
  const t0=performance.now(),tsent=Date.now();
  try{
    const res=await F(s.url,{method:s.method,headers:s.headers,body:s.body,credentials:'include'});
    const text=await res.text(),ms=Math.round(performance.now()-t0);
    const hs=[...res.headers].map(([k,v])=>k+': '+v).join('\n');
    cur.last=pretty(text);
    try{const u=new URL(s.url);let j=null;try{j=JSON.parse(s.body)}catch{}const jo=j&&typeof j==='object'&&!Array.isArray(j)?j:null;
      cur.calls.push({t:Date.now(),ts:tsent,status:res.status,pairs:[...u.searchParams],pv:$$('.r[data-k=p]').map(r=>r.children[2].value),body:jo,raw:jo?null:(s.body||null),headers:s.headers,res:text,replay:true});
      log.push({method:s.method,url:s.url,status:res.status,reqHeaders:s.headers,reqBody:s.body||null,resBody:text,t:Date.now(),ts:tsent,replay:true});
      $('#hist').innerHTML=H(histHTML())}catch(e2){}
    out(`<div><span class="st ${res.ok?'ok':'bad'}">${res.status} ${esc(res.statusText)}</span> <span class="hint">${ms} ms · ${text.length} bytes</span></div>${boxHTML(cur.last,'response-'+slug())}<details><summary class="hint">Response headers</summary><pre>${esc(hs)}</pre></details>`);
  }catch(err){
    out(`<span class="st bad">Request failed</span><pre>${esc(err.message)}</pre><div class="hint">If this endpoint is on a different origin than the page, the browser enforces CORS. Same-origin endpoints work.</div>`);
  }
}
function copyText(t){
  const fb=()=>new Promise((ok,no)=>{
    const ta=document.createElement('textarea');ta.value=t;ta.style.cssText='position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);ta.focus();ta.select();
    let r=false;try{r=document.execCommand('copy')}catch(e){}
    ta.remove();r?ok():no(new Error('copy blocked'));
  });
  return navigator.clipboard&&window.isSecureContext?navigator.clipboard.writeText(t).catch(fb):fb();
}
function curl(){
  const s=spec(),q=x=>"'"+String(x).replace(/'/g,"'\\''")+"'";
  let c=`curl -X ${s.method} ${q(s.url)}`;
  Object.entries(s.headers).forEach(([k,v])=>c+=` \\\n  -H ${q(k+': '+v)}`);
  if(s.body)c+=` \\\n  --data-raw ${q(s.body)}`;
  const b=$('#curl');
  copyText(c).then(()=>b.textContent='Copied',()=>{b.textContent='Copy failed, see console';console.log(c)});
  setTimeout(()=>b.textContent='Copy as cURL',1400);
}
function open(){
  isOpen=true;$('#app').classList.add('open');$('#pill').style.display='none';
  document.documentElement.style.overflow='hidden';
  if(!cur&&eps.size)cur=[...eps.values()][0];
  renderList();renderMain();
}
function close(){isOpen=false;$('#app').classList.remove('open');$('#pill').style.display='';document.documentElement.style.overflow=''}

$('#pill').onclick=open;
$('#close').onclick=close;
function reset(){eps.clear();for(const k in pool)delete pool[k];log.length=0;cur=null;total=0}
$('#clr').onclick=()=>{reset();pill();renderList();renderMain()};
$('#save').onclick=()=>{
  const blob=new Blob([JSON.stringify({siphon:1,origin:location.origin,saved:new Date().toISOString(),calls:log})],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);
  a.download='siphon-'+location.hostname+'-'+new Date().toISOString().slice(0,16).replace(/[:T]/g,'-')+'.json';
  R.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
};
let mode='add';
$('#ladd').onclick=()=>{mode='add';$('#fl').click()};
$('#lrep').onclick=()=>{mode='replace';$('#fl').click()};
$('#fl').onchange=async ev=>{
  const f=ev.target.files[0];ev.target.value='';if(!f)return;
  try{
    const j=JSON.parse(await f.text());let recs;
    if(j.log&&j.log.entries)recs=j.log.entries.map(x=>{
      const h={};(x.request.headers||[]).forEach(a=>h[a.name]=a.value);
      let t=x.response.content&&x.response.content.text||'';
      if(x.response.content&&x.response.content.encoding==='base64'){try{t=atob(t)}catch{}}
      return{method:x.request.method,url:x.request.url,status:x.response.status,reqHeaders:h,reqBody:x.request.postData&&x.request.postData.text,resBody:t,ts:Date.parse(x.startedDateTime)||undefined,t:(Date.parse(x.startedDateTime)+(x.time||0))||undefined};
    });
    else recs=Array.isArray(j)?j:j.calls;
    if(!Array.isArray(recs))throw new Error('Unrecognised file');
    if(mode==='replace')reset();
    loading=true;const before=log.length;
    recs.forEach(r=>{try{add({...r})}catch(err){}});
    loading=false;
    if(!cur&&eps.size)cur=[...eps.values()][0];
    pill();renderList();renderMain();
    $('#stat').textContent+=` · loaded ${log.length-before} calls (${mode})`;
  }catch(err){loading=false;$('#stat').textContent='Could not load file: '+err.message}
};
$('#exp').onclick=()=>{
  const dump=[...eps.values()].map(e=>({method:e.method,origin:e.origin,path:e.tpl,query:Object.fromEntries(Object.entries(e.q).map(([k,v])=>[k,[...v]])),body:Object.fromEntries(Object.entries(e.b).map(([k,v])=>[k,[...v]])),sampleStatus:e.sample.status}));
  const txt=JSON.stringify(dump,null,2);
  copyText(txt).then(()=>{$('#exp').textContent='Copied'},()=>{$('#exp').textContent='Copy failed, see console';console.log(txt)});
  setTimeout(()=>$('#exp').textContent='Copy JSON',1800);
};
$('#q').addEventListener('input',renderList);
$('#sort').addEventListener('change',renderList);
$('#list').addEventListener('click',e=>{const d=e.target.closest('.ep');if(d){cur=eps.get(d.dataset.k);renderList();renderMain()}});
$('#list').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.target.click()}});
const main=$('#main');
main.addEventListener('input',e=>{if(e.target.closest('.r')||e.target.id==='org')upUrl()});
main.addEventListener('change',e=>{if(e.target.closest('.r')||e.target.id==='mth')upUrl()});
main.addEventListener('click',e=>{
  const h=e.target.closest('.h');if(h){cur.sel=+h.dataset.i;renderMain(true);return}
  const b=e.target.closest('button');if(!b)return;
  if(b.id==='send')send();
  else if(b.id==='curl')curl();
  else if(b.id==='aq'){const n=$('#nq').value.trim();if(n){S(cur.q,n);(cur.add??=new Set()).add(n);renderMain()}}
  else if(b.dataset.t)tab(b.dataset.t);
  else if(b.dataset.bx)boxAct(b);
});

window.__siphon={open,close,eps};
/* calls that happened before injection: URLs only, replayed as GET (no bodies captured) */
performance.getEntriesByType('resource').forEach(p=>{
  if(/fetch|xmlhttprequest/.test(p.initiatorType)&&p.responseStatus>=200&&p.responseStatus<300)add({method:'GET',url:p.name,status:p.responseStatus,reqHeaders:{},resBody:'',t:Math.round(performance.timeOrigin+p.responseEnd),ts:Math.round(performance.timeOrigin+p.startTime)});
});
pill();
console.log('%cSiphon is recording fetch and XHR calls. Click the blue pill, or run __siphon.open().','font-weight:bold');
})();
