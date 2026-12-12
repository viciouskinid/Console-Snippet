/* Image gallery overlay — paste into the DevTools Console of any page.
   Shows every image on the page in a gallery; tick the ones you want and
   download them as a single .zip. Re-pasting just reopens the gallery. */
(function main() {
  'use strict';
  const NAME = 'imageGallery';
  // Set by the "Cross-site helper" when this script is pasted into an image host's own tab.
  const seed = Array.isArray(window.__igSeed) ? window.__igSeed.slice() : null;
  try { delete window.__igSeed; } catch (e) { /* ignore */ }
  const TITLE = 'Image gallery';
  const KEY = '__' + NAME;

  // Idempotent: second paste only reopens.
  if (window[KEY]) { window[KEY].open(); return; }

  const _fetch = window.fetch.bind(window); // original fetch, used for downloads

  // ---------- helpers ----------
  let TP = null;
  try {
    if (window.trustedTypes && trustedTypes.createPolicy) {
      TP = trustedTypes.createPolicy(NAME + '-' + Math.random().toString(36).slice(2), { createHTML: s => s });
    }
  } catch (e) { TP = null; }
  const H = s => (TP ? TP.createHTML(s) : s);
  const setHTML = (el, s) => { el.innerHTML = H(s); };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function download(blob, filename) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url; a.download = filename; a.style.display = 'none';
    document.documentElement.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
  }

  async function copyText(text) {
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.documentElement.appendChild(ta);
      ta.focus(); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    };
    try {
      if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
        try { await navigator.clipboard.writeText(text); return true; } catch (e) { return fallback(); }
      }
      return fallback();
    } catch (e) { return false; }
  }

  // ---------- zip writer (store, no compression; images are already compressed) ----------
  const CRC_T = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    CRC_T[n] = c >>> 0;
  }
  const crc32 = b => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };
  function makeZip(files) {
    if (files.length > 65535) throw new Error('Too many files for a ZIP (max 65535)');
    const enc = new TextEncoder();
    const parts = [], central = [];
    let off = 0;
    const d = new Date();
    const dt = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    for (const f of files) {
      const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, tm, true); lh.setUint16(12, dt, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, sz, true); lh.setUint32(22, sz, true);
      lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), nm, f.data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, tm, true); ch.setUint16(14, dt, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, sz, true); ch.setUint32(24, sz, true);
      ch.setUint16(28, nm.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true);
      ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true); ch.setUint32(42, off, true);
      central.push(new Uint8Array(ch.buffer), nm);
      off += 30 + nm.length + sz;
      if (off > 0xFFFFFFFF) throw new Error('ZIP would exceed 4 GB; select fewer images');
    }
    let cdSize = 0;
    for (const p of central) cdSize += p.length;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }

  // ---------- image discovery ----------
  const LAZY_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-lazy', 'data-full', 'data-hi-res-src'];
  const IMG_EXT = /\.(jpe?g|png|gif|webp|avif|svg|bmp|ico|tiff?|apng)$/i;

  function largestFromSrcset(s) {
    if (!s) return '';
    const re = /(\S+)(?:\s+([\d.]+)([wx]))?\s*(?:,|$)/g;
    let m, best = '', bestN = -1;
    while ((m = re.exec(s))) {
      const n = m[2] ? parseFloat(m[2]) : 0;
      if (n > bestN) { bestN = n; best = m[1]; }
      if (re.lastIndex >= s.length) break;
    }
    return best;
  }

  function collect() {
    const found = new Map();
    const add = (u, kind, base) => {
      if (!u) return;
      u = String(u).trim();
      if (!u || /^(javascript|about):/i.test(u)) return;
      let abs;
      try { abs = new URL(u, base || document.baseURI).href; } catch (e) { return; }
      if (abs.startsWith('data:') && abs.length < 40) return;
      if (!found.has(abs)) found.set(abs, { url: abs, kind });
    };

    const visit = (rootNode, base) => {
      let els;
      try { els = rootNode.querySelectorAll('*'); } catch (e) { return; }
      els.forEach(el => {
        if (el === host) return;
        const tag = el.tagName;
        try {
          if (tag === 'IMG') {
            for (const a of LAZY_ATTRS) add(el.getAttribute(a), 'img', base);
            add(largestFromSrcset(el.getAttribute('data-srcset')), 'img', base);
            const big = largestFromSrcset(el.getAttribute('srcset'));
            add(big || el.currentSrc || el.getAttribute('src'), 'img', base);
          } else if (tag === 'SOURCE') {
            const p = el.parentElement;
            if (p && p.tagName === 'PICTURE') add(largestFromSrcset(el.getAttribute('srcset')), 'img', base);
          } else if (tag === 'VIDEO') {
            add(el.getAttribute('poster'), 'img', base);
          } else if (tag === 'INPUT' && el.type === 'image') {
            add(el.getAttribute('src'), 'img', base);
          } else if (tag.toLowerCase() === 'image') {
            add(el.getAttribute('href') || el.getAttribute('xlink:href'), 'img', base);
          } else if (tag === 'A') {
            const h = el.getAttribute('href');
            if (h) {
              try {
                const u = new URL(h, base);
                if (IMG_EXT.test(u.pathname)) add(u.href, 'link', base);
              } catch (e) { /* ignore */ }
            }
          }
          const view = el.ownerDocument.defaultView || window;
          const bg = view.getComputedStyle(el).backgroundImage;
          if (bg && bg !== 'none') {
            const re = /url\(\s*(['"]?)(.*?)\1\s*\)/g;
            let m;
            while ((m = re.exec(bg))) add(m[2], 'bg', base);
          }
        } catch (e) { /* keep going */ }
        if (el.shadowRoot) visit(el.shadowRoot, base);
        if (tag === 'IFRAME') {
          try { if (el.contentDocument) visit(el.contentDocument, el.contentDocument.baseURI); } catch (e) { /* cross-origin */ }
        }
      });
    };
    visit(document, document.baseURI);

    try {
      document.querySelectorAll('meta[property="og:image"],meta[property="og:image:url"],meta[name="twitter:image"],meta[name="twitter:image:src"]')
        .forEach(m => add(m.getAttribute('content'), 'meta'));
      document.querySelectorAll('link[rel~="icon"],link[rel="apple-touch-icon"],link[rel="image_src"]')
        .forEach(l => add(l.getAttribute('href'), 'meta'));
    } catch (e) { /* ignore */ }

    return [...found.values()];
  }

  // ---------- shell ----------
  const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.root{--bg:#fff;--fg:#1a1a1f;--mut:#6b6b76;--bd:#d8d8de;--card:#f4f4f7;--ac:#2563eb;--acfg:#fff;--err:#c2410c;
  font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg)}
@media(prefers-color-scheme:dark){.root{--bg:#15151a;--fg:#ececf1;--mut:#9b9ba8;--bd:#34343d;--card:#212128;--ac:#6b95ff;--acfg:#0b0b10;--err:#fb923c}}
.app{position:fixed;inset:0;background:var(--bg);display:none;flex-direction:column;z-index:1}
.app.open{display:flex}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--bd)}
.title{font-size:15px;margin-right:4px}
button,input,select{font:inherit;color:var(--fg);background:var(--card);border:1px solid var(--bd);border-radius:8px;padding:6px 10px}
button{cursor:pointer}
button:hover:not(:disabled){border-color:var(--ac)}
button:disabled{opacity:.5;cursor:default}
[hidden]{display:none!important}
button.pri{background:var(--ac);color:var(--acfg);border-color:var(--ac);font-weight:600}
:focus-visible{outline:2px solid var(--ac);outline-offset:2px}
input[type=search]{min-width:160px;flex:0 1 220px}
.st{color:var(--mut);font-size:13px;margin-left:auto}
.main{flex:1 1 0;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:12px 12px 84px;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;align-content:start;grid-auto-rows:max-content}
.empty{grid-column:1/-1;color:var(--mut);padding:40px 0;text-align:center}
.card{position:relative;border:2px solid var(--bd);border-radius:10px;background:var(--card);cursor:pointer;overflow:hidden;user-select:none}
.card.hid{display:none}
.card.on{border-color:var(--ac)}
.thumb{height:150px;display:flex;align-items:center;justify-content:center;
  background:repeating-conic-gradient(#8883 0 25%,#0000 0 50%) 50%/16px 16px}
.thumb img{max-width:100%;max-height:100%;object-fit:contain;display:block}
.card.err .thumb::after{content:"preview unavailable";color:var(--err);font-size:12px;padding:6px;text-align:center}
.cb{position:absolute;top:6px;left:6px;width:22px;height:22px;border-radius:6px;border:2px solid var(--bd);background:var(--bg);
  display:flex;align-items:center;justify-content:center;font-size:14px;color:transparent}
.card.on .cb{background:var(--ac);border-color:var(--ac);color:var(--acfg)}
.view{position:absolute;top:6px;right:6px;width:26px;height:26px;padding:0;line-height:1;border-radius:6px;background:var(--bg)}
.meta{padding:6px 8px 8px}
.nm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12.5px}
.sub{color:var(--mut);font-size:12px}
.badge{display:none;position:absolute;top:8px;left:34px;background:var(--ac);color:var(--acfg);font-size:10px;font-weight:700;padding:2px 7px;border-radius:10px}
.card.new .badge{display:block}
.live{display:flex;align-items:center;gap:5px;color:var(--mut);font-size:13px;cursor:pointer}
.live input{padding:0;margin:0}
.toggle{position:fixed;right:16px;bottom:16px;width:150px;height:40px;padding:0;z-index:2;border-radius:20px;
  background:var(--ac);color:var(--acfg);border:0;font-weight:600;box-shadow:0 2px 10px #0004}
.toggle:hover:not(:disabled){filter:brightness(1.08)}
`;

  const host = document.createElement('div');
  host.setAttribute('data-' + NAME, '');
  host.style.position = 'fixed';
  host.style.top = '0';
  host.style.left = '0';
  host.style.width = '0';
  host.style.height = '0';
  host.style.zIndex = '2147483647';
  const shadow = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  shadow.adoptedStyleSheets = [sheet];

  const root = document.createElement('div');
  root.className = 'root';
  setHTML(root, `
<div class="app" id="app" role="dialog" aria-label="${esc(TITLE)}">
  <div class="bar">
    <strong class="title">${esc(TITLE)}</strong>
    <input id="q" type="search" placeholder="Filter by URL" aria-label="Filter by URL">
    <select id="sz" aria-label="Minimum size">
      <option value="0">Any size</option><option value="100">≥ 100 px</option><option value="200">≥ 200 px</option>
      <option value="400">≥ 400 px</option><option value="800">≥ 800 px</option>
    </select>
    <select id="ty" aria-label="Image source">
      <option value="">All sources</option><option value="img">Page images</option><option value="bg">CSS backgrounds</option>
      <option value="link">Linked images</option><option value="meta">Meta &amp; icons</option>
    </select>
    <button id="all" title="Select every image currently shown (respects the filters)">Select all</button>
    <button id="none" title="Untick every image">Deselect all</button>
    <button id="cp">Copy URLs</button>
    <button id="rs">Rescan</button>
    <label class="live" title="Watch the page and add images as they appear"><input id="live" type="checkbox" checked> Live</label>
    <button id="de" title="Save each ticked image as its own file">Download selected</button>
    <button id="dl" class="pri">Download ZIP</button>
    <button id="xs" hidden title="For images the page can't read (CORS): opens the image host in a new tab and copies a script to paste there">Cross-site helper</button>
    <span id="st" class="st" role="status"></span>
  </div>
  <div class="main" id="grid"></div>
</div>
<button id="tg" class="toggle" aria-label="Open image gallery"></button>`);
  shadow.appendChild(root);
  document.documentElement.appendChild(host);

  const $ = id => shadow.getElementById(id);
  const app = $('app'), grid = $('grid'), tg = $('tg'), st = $('st');
  const qEl = $('q'), szEl = $('sz'), tyEl = $('ty'), dlBtn = $('dl'), deBtn = $('de'), xsBtn = $('xs');

  // ---------- state ----------
  let items = [];
  let seq = 0;
  let isOpen = false, busy = false;
  let prevHtml = '', prevBody = '';
  const KIND_LABEL = { img: 'image', bg: 'background', link: 'linked file', meta: 'meta / icon' };

  const byId = id => items.find(i => i.id === id);
  const shortName = u => {
    if (u.startsWith('data:')) return 'data: URL (' + u.slice(5, u.indexOf(';') > 0 ? u.indexOf(';') : 20) + ')';
    if (u.startsWith('blob:')) return 'blob: URL';
    try {
      const p = new URL(u);
      return decodeURIComponent(p.pathname.split('/').filter(Boolean).pop() || p.hostname);
    } catch (e) { return u; }
  };
  const dimText = it => (it.err ? 'preview unavailable' : it.w && it.h ? it.w + '×' + it.h : it.loaded ? 'vector / unknown size' : '…');
  const setStatus = msg => { st.textContent = msg || ''; };

  function isVisible(it) {
    const q = qEl.value.trim().toLowerCase();
    if (q && !it.url.toLowerCase().includes(q)) return false;
    const ty = tyEl.value;
    if (ty && it.kind !== ty) return false;
    const min = parseInt(szEl.value, 10) || 0;
    if (min && it.w && it.h && Math.max(it.w, it.h) < min) return false;
    return true;
  }

  function updateCounts() {
    const shown = items.filter(i => i.vis).length;
    const sel = items.filter(i => i.checked).length;
    setStatusCounts(shown, sel);
    dlBtn.textContent = 'Download ZIP' + (sel ? ' (' + sel + ')' : '');
    dlBtn.disabled = busy || !sel;
    deBtn.textContent = 'Download selected' + (sel ? ' (' + sel + ')' : '');
    deBtn.disabled = busy || !sel;
  }
  let lastMsg = '';
  function setStatusCounts(shown, sel) {
    if (busy) return;
    const fresh = items.filter(i => i.isNew).length;
    st.textContent = lastMsg || (shown + ' shown · ' + sel + ' selected · ' + items.length + ' found' + (fresh ? ' · ' + fresh + ' new' : ''));
  }

  function applyFilter() {
    items.forEach(it => {
      it.vis = isVisible(it);
      const c = grid.querySelector('[data-id="' + it.id + '"]');
      if (c) c.classList.toggle('hid', !it.vis);
    });
    updateCounts();
  }

  const cardHTML = it => `
<div class="card${it.checked ? ' on' : ''}${it.isNew ? ' new' : ''}" role="checkbox" aria-checked="${it.checked}" tabindex="0" data-id="${it.id}" aria-label="${esc(shortName(it.url))}">
  <div class="thumb"><img src="${esc(it.url)}" alt="" decoding="async"></div>
  <span class="cb" aria-hidden="true">✓</span>
  <span class="badge">NEW</span>
  <button class="view" data-act="view" aria-label="Open image in new tab" title="Open in new tab">↗</button>
  <div class="meta"><div class="nm" title="${esc(it.url)}">${esc(shortName(it.url))}</div>
  <div class="sub"><span data-dim>${esc(dimText(it))}</span> · ${esc(KIND_LABEL[it.kind] || it.kind)}</div></div>
</div>`;

  function renderGrid() {
    if (!items.length) {
      setHTML(grid, '<div class="empty">No images found on this page.</div>');
      return;
    }
    setHTML(grid, items.map(cardHTML).join(''));
  }

  let sinceOpen = 0; // images discovered by monitoring since the gallery was last opened

  function updateToggleLabel() {
    const extra = !isOpen && sinceOpen ? ' +' + sinceOpen : '';
    tg.textContent = isOpen ? 'Back to page' : 'Images (' + items.length + ')' + extra;
    tg.setAttribute('aria-label', isOpen ? 'Back to page' : 'Open image gallery' + (sinceOpen ? ', ' + sinceOpen + ' new' : ''));
  }

  // Additive: keeps everything already found (and its selection), adds whatever is new.
  function scan() {
    const have = new Set(items.map(i => i.url));
    collect().forEach(f => {
      if (!have.has(f.url)) items.push({ id: ++seq, url: f.url, kind: f.kind, checked: false, w: 0, h: 0, loaded: false, err: false, vis: true, isNew: false });
    });
    lastMsg = '';
    renderGrid();
    applyFilter();
    updateToggleLabel();
  }

  // Called by the monitors with freshly discovered images; appends cards without disturbing the grid.
  function addNew(found) {
    const have = new Set(items.map(i => i.url));
    const fresh = found.filter(f => f && f.url && !have.has(f.url));
    if (!fresh.length) return 0;
    const added = fresh.map(f => ({ id: ++seq, url: f.url, kind: f.kind, checked: false, w: 0, h: 0, loaded: false, err: false, vis: true, isNew: true }));
    items.push(...added);
    sinceOpen += added.length;
    if (isOpen) {
      const empty = grid.querySelector('.empty');
      if (empty) empty.remove();
      const tmp = document.createElement('div');
      setHTML(tmp, added.map(cardHTML).join(''));
      while (tmp.firstChild) grid.appendChild(tmp.firstChild);
      applyFilter();
    }
    updateToggleLabel();
    return added.length;
  }

  function setChecked(it, v) {
    it.checked = v;
    const c = grid.querySelector('[data-id="' + it.id + '"]');
    if (c) { c.classList.toggle('on', v); c.setAttribute('aria-checked', String(v)); }
  }

  // ---------- open / close ----------
  function open() {
    scan();
    if (isOpen) return;
    isOpen = true;
    prevHtml = document.documentElement.style.overflow;
    prevBody = document.body ? document.body.style.overflow : '';
    document.documentElement.style.overflow = 'hidden';
    if (document.body) document.body.style.overflow = 'hidden';
    app.classList.add('open');
    sinceOpen = 0;
    updateToggleLabel();
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    sinceOpen = 0;
    items.forEach(i => { i.isNew = false; });
    grid.querySelectorAll('.card.new').forEach(c => c.classList.remove('new'));
    document.documentElement.style.overflow = prevHtml;
    if (document.body) document.body.style.overflow = prevBody;
    app.classList.remove('open');
    updateToggleLabel();
  }

  // ---------- zip download ----------
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg',
    'image/avif': 'avif', 'image/bmp': 'bmp', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/apng': 'png', 'image/tiff': 'tif' };

  function nameFor(it, type, index, used, reencoded) {
    let base = '';
    if (!it.url.startsWith('data:') && !it.url.startsWith('blob:')) {
      try { base = decodeURIComponent(new URL(it.url).pathname.split('/').filter(Boolean).pop() || ''); } catch (e) { base = ''; }
    }
    base = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
    if (!base) base = 'image-' + (index + 1);
    if (reencoded) base = base.replace(/\.[A-Za-z0-9]{2,5}$/, '') + '.png';
    const te = EXT[(type || '').split(';')[0].trim().toLowerCase()];
    if (!/\.[A-Za-z0-9]{2,5}$/.test(base)) base += '.' + (te || 'img');
    if (base.length > 120) { const d = base.lastIndexOf('.'); base = base.slice(0, 110) + base.slice(d); }
    let n = base, k = 2;
    const dot = base.lastIndexOf('.');
    while (used.has(n.toLowerCase())) { n = base.slice(0, dot) + '-' + k + base.slice(dot); k++; }
    used.add(n.toLowerCase());
    return n;
  }

  function decodeDataUrl(u) {
    const m = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/.exec(u);
    if (!m) throw new Error('unreadable data: URL');
    const type = m[1] || 'text/plain';
    if (/;base64/i.test(m[2])) {
      const bin = atob(decodeURIComponent(m[3]).replace(/\s/g, ''));
      const data = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      return { data, type };
    }
    return { data: new TextEncoder().encode(decodeURIComponent(m[3])), type };
  }

  // Last resort for images the page itself may read but fetch() may not (e.g. blocked by CSP):
  // draw the loaded image to a canvas. Re-encodes to PNG, and fails for cross-origin images.
  async function viaCanvas(u) {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('image failed to load')); img.src = u; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || 300; c.height = img.naturalHeight || 150;
    c.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('canvas export failed'))), 'image/png'));
    return { data: new Uint8Array(await blob.arrayBuffer()), type: 'image/png', reencoded: true };
  }

  async function fetchOne(it) {
    const u = it.url;
    if (u.startsWith('data:')) return decodeDataUrl(u);
    let same = false, host = '';
    try { const p = new URL(u); same = p.origin === location.origin; host = p.hostname; } catch (e) { same = false; }
    const tries = same
      ? [{ credentials: 'include' }]
      : [{ mode: 'cors', credentials: 'omit' }, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }];
    let status = 0;
    for (const opts of tries) {
      try {
        const r = await _fetch(u, opts);
        if (!r.ok) { status = r.status; continue; }
        const b = await r.blob();
        return { data: new Uint8Array(await b.arrayBuffer()), type: b.type };
      } catch (e) { status = 0; }
    }
    if (same || u.startsWith('blob:')) {
      try { return await viaCanvas(u); } catch (e) { /* fall through to the error below */ }
    }
    if (status) throw new Error('HTTP ' + status + (status === 403 || status === 401 ? ' (host refuses requests from this page, e.g. hotlink protection)' : ''));
    throw new Error(same || u.startsWith('blob:')
      ? 'blocked by the page\'s security policy (CSP) or a network error'
      : 'blocked by CORS: ' + (host || 'the image host') + ' does not let other sites read its files');
  }

  async function downloadZip() {
    const sel = items.filter(i => i.checked);
    if (!sel.length || busy) return;
    busy = true; dlBtn.disabled = true;
    const results = new Array(sel.length), failed = [];
    let done = 0, next = 0;
    const worker = async () => {
      while (next < sel.length) {
        const i = next++;
        try { results[i] = await fetchOne(sel[i]); }
        catch (e) { failed.push({ url: sel[i].url, err: String((e && e.message) || e) }); }
        done++;
        st.textContent = 'Fetching ' + done + '/' + sel.length + '…';
      }
    };
    try {
      await Promise.all([worker(), worker(), worker(), worker()]);
      const used = new Set(['_failed.txt']);
      const files = [];
      sel.forEach((it, i) => {
        if (results[i]) files.push({ name: nameFor(it, results[i].type, i, used, results[i].reencoded), data: results[i].data });
      });
      const reenc = results.filter(r => r && r.reencoded).length;
      noteFailures(failed);
      if (failed.length) {
        const txt = 'These images could not be fetched.\r\n\r\n' +
          'Why: a page may DISPLAY an image from any website, but a script may only READ its file data if the\r\n' +
          'image host allows it (CORS). Many CDNs do not. The images below can still be saved by opening each\r\n' +
          'URL in its own tab (right-click > Save image as), or by pasting the list into a download tool\r\n' +
          '(for example: wget -i list.txt).\r\n\r\n' + failed.map(f => f.url + '   [' + f.err + ']').join('\r\n') + '\r\n';
        files.push({ name: '_failed.txt', data: new TextEncoder().encode(txt) });
      }
      if (!files.length || (files.length === 1 && failed.length)) {
        const why = [...new Set(failed.map(f => f.err))].slice(0, 2).join(' / ');
        console.warn('[' + NAME + '] could not fetch:', failed);
        lastMsg = 'None of the ' + sel.length + ' images could be fetched: ' + why + '.' + (xsBtn.hidden ? ' Use "Copy URLs" instead.' : ' Try "Cross-site helper" or "Copy URLs".');
      } else {
        const zip = makeZip(files);
        download(zip, (location.hostname || 'page').replace(/[^\w.-]/g, '_') + '-images.zip');
        if (failed.length) console.warn('[' + NAME + '] could not fetch:', failed);
        lastMsg = 'Saved ' + (files.length - (failed.length ? 1 : 0)) + ' images' +
          (reenc ? ' (' + reenc + ' re-saved as PNG because the page blocks direct download)' : '') +
          (failed.length ? ' · ' + failed.length + ' failed (see _failed.txt)' + (xsBtn.hidden ? '' : ' — try "Cross-site helper"') : '') + '.';
      }
    } catch (e) {
      lastMsg = 'ZIP failed: ' + ((e && e.message) || e);
      console.error('[' + NAME + ']', e);
    }
    busy = false;
    updateCounts();
  }

  // ---------- separate-file download + cross-site helper ----------
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let lastFailed = [], xsIdx = 0;
  const originOf = u => { try { return new URL(u).origin; } catch (e) { return ''; } };
  const isCross = u => /^https?:/i.test(u) && originOf(u) !== location.origin;

  function noteFailures(failed) {
    lastFailed = failed.slice();
    xsBtn.hidden = !failed.some(f => isCross(f.url));
  }

  async function downloadEach() {
    const sel = items.filter(i => i.checked);
    if (!sel.length || busy) return;
    busy = true; deBtn.disabled = true; dlBtn.disabled = true;
    const used = new Set(), failed = [];
    let ok = 0;
    for (let i = 0; i < sel.length; i++) {
      st.textContent = 'Saving ' + (i + 1) + '/' + sel.length + '…';
      try {
        const r = await fetchOne(sel[i]);
        download(new Blob([r.data], { type: r.type || 'application/octet-stream' }), nameFor(sel[i], r.type, i, used, r.reencoded));
        ok++;
        await sleep(300); // gentle pacing so the browser accepts every download
      } catch (e) { failed.push({ url: sel[i].url, err: String((e && e.message) || e) }); }
    }
    noteFailures(failed);
    if (failed.length) console.warn('[' + NAME + '] could not fetch:', failed);
    lastMsg = 'Saved ' + ok + ' file' + (ok === 1 ? '' : 's') + (failed.length ? ' · ' + failed.length + ' failed: ' + [...new Set(failed.map(f => f.err))].slice(0, 2).join(' / ') + (xsBtn.hidden ? '' : ' — try "Cross-site helper"') : '') + '.';
    busy = false;
    updateCounts();
  }

  // Images on another site can't be read from this page, but they can from a tab on that site itself.
  // Copies this very script plus the failed URLs; pasted in the host's tab, it downloads them there.
  async function crossSiteHelper() {
    const groups = new Map();
    lastFailed.forEach(f => {
      if (!isCross(f.url)) return;
      const o = originOf(f.url);
      if (!groups.has(o)) groups.set(o, []);
      groups.get(o).push(f.url);
    });
    const list = [...groups.entries()];
    if (!list.length) { lastMsg = 'No cross-site images to hand over.'; updateCounts(); return; }
    const idx = xsIdx % list.length; xsIdx++;
    const [o, urls] = list[idx];
    const snippet = 'window.__igSeed=' + JSON.stringify(urls) + ';(' + main.toString() + ')();';
    const ok = await copyText(snippet);
    if (!ok) console.log(snippet);
    window.open(urls[0], '_blank', 'noopener');
    lastMsg = (ok ? 'Script copied. ' : 'Copy failed (script printed in the console). ') + 'In the tab that just opened (' + originOf(o) + '): DevTools → Console → paste → Enter, then Download ZIP.' +
      (list.length > 1 ? ' (site ' + (idx + 1) + ' of ' + list.length + ' — click again for the next)' : '');
    updateCounts();
  }
  deBtn.addEventListener('click', downloadEach);
  xsBtn.addEventListener('click', crossSiteHelper);

  // ---------- events (wired after the UI exists) ----------
  tg.addEventListener('click', () => (isOpen ? close() : open()));
  document.addEventListener('keydown', e => { if (isOpen && e.key === 'Escape') close(); }, true);

  grid.addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (!card) return;
    const it = byId(Number(card.dataset.id));
    if (!it) return;
    if (e.target.closest('[data-act="view"]')) { window.open(it.url, '_blank', 'noopener'); return; }
    setChecked(it, !it.checked);
    lastMsg = ''; updateCounts();
  });
  grid.addEventListener('keydown', e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    const card = e.target.closest('.card');
    if (!card || e.target.closest('[data-act="view"]')) return;
    e.preventDefault();
    const it = byId(Number(card.dataset.id));
    if (it) { setChecked(it, !it.checked); lastMsg = ''; updateCounts(); }
  });
  // load/error don't bubble; capture them to learn each image's size
  grid.addEventListener('load', e => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    const card = img.closest('.card');
    const it = card && byId(Number(card.dataset.id));
    if (!it) return;
    it.w = img.naturalWidth; it.h = img.naturalHeight; it.loaded = true;
    const d = card.querySelector('[data-dim]');
    if (d) d.textContent = dimText(it);
    const v = isVisible(it);
    if (v !== it.vis) { it.vis = v; card.classList.toggle('hid', !v); updateCounts(); }
  }, true);
  grid.addEventListener('error', e => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    const card = img.closest('.card');
    const it = card && byId(Number(card.dataset.id));
    if (!it) return;
    it.err = true;
    card.classList.add('err');
    const d = card.querySelector('[data-dim]');
    if (d) d.textContent = dimText(it);
  }, true);

  [qEl, szEl, tyEl].forEach(el => el.addEventListener(el === qEl ? 'input' : 'change', () => { lastMsg = ''; applyFilter(); }));
  $('all').addEventListener('click', () => { items.forEach(it => { if (it.vis) setChecked(it, true); }); lastMsg = ''; updateCounts(); });
  $('none').addEventListener('click', () => { items.forEach(it => setChecked(it, false)); lastMsg = ''; updateCounts(); });
  $('rs').addEventListener('click', () => scan());
  $('cp').addEventListener('click', async () => {
    let list = items.filter(i => i.checked);
    if (!list.length) list = items.filter(i => i.vis);
    const text = list.map(i => i.url).join('\n');
    const ok = await copyText(text);
    if (!ok) console.log(text);
    lastMsg = ok ? 'Copied ' + list.length + ' URLs.' : 'Copy failed (URLs printed to the console).';
    updateCounts();
  });
  dlBtn.addEventListener('click', downloadZip);

  // ---------- live monitoring ----------
  let live = true, timer = null, lastRun = 0, cost = 0;

  // Rescan the DOM, but throttled, and slower on pages where a scan is expensive.
  function schedule() {
    if (!live || timer) return;
    const wait = Math.max(500, lastRun + Math.max(1500, cost * 20) - Date.now());
    timer = setTimeout(() => {
      timer = null;
      lastRun = Date.now();
      const t0 = performance.now();
      try {
        const n = addNew(collect());
        if (n) { lastMsg = ''; updateCounts(); }
      } catch (e) { console.error('[' + NAME + ']', e); }
      cost = performance.now() - t0;
    }, wait);
  }

  const relevant = recs => {
    for (const r of recs) {
      if (r.type === 'childList') {
        for (const n of r.addedNodes) if (n.nodeType === 1 && n !== host) return true;
      } else if (r.type === 'attributes') {
        const t = r.target;
        if ((t === document.documentElement || t === document.body) && r.attributeName === 'style') continue; // our own scroll lock
        return true;
      }
    }
    return false;
  };
  try {
    const mo = new MutationObserver(recs => { if (live && relevant(recs)) schedule(); });
    mo.observe(document.documentElement, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['src', 'srcset', 'style', 'class', 'href', 'poster', 'data-src', 'data-srcset', 'data-original', 'data-lazy-src']
    });
  } catch (e) { /* page forbids it; Rescan still works */ }

  // Catches images loaded by script (new Image(), fetch, CSS) that may never sit in the DOM.
  try {
    const po = new PerformanceObserver(list => {
      if (!live) return;
      const m = new Map();
      for (const e of list.getEntries()) {
        const t = e.initiatorType;
        let path = '';
        try { path = new URL(e.name).pathname; } catch (x) { /* ignore */ }
        if (t === 'img' || t === 'image' || ((t === 'css' || t === 'fetch' || t === 'xmlhttprequest' || t === 'other') && IMG_EXT.test(path))) {
          m.set(e.name, { url: e.name, kind: t === 'css' ? 'bg' : 'img' });
        }
      }
      if (m.size && addNew([...m.values()]) && isOpen) { lastMsg = ''; updateCounts(); }
    });
    po.observe({ type: 'resource', buffered: false });
  } catch (e) { /* unsupported */ }

  $('live').addEventListener('change', e => { live = e.target.checked; if (live) schedule(); });

  // ---------- go ----------
  try { items = collect().map(f => ({ id: ++seq, url: f.url, kind: f.kind, checked: false, w: 0, h: 0, loaded: false, err: false, vis: true, isNew: false })); } catch (e) { items = []; }
  updateToggleLabel();

  window[KEY] = { open, close, rescan: scan, get items() { return items.slice(); } };
  if (seed) {
    seed.forEach(u => {
      const hit = items.find(i => i.url === u);
      if (hit) hit.checked = true;
      else items.push({ id: ++seq, url: u, kind: 'img', checked: true, w: 0, h: 0, loaded: false, err: false, vis: true, isNew: false });
    });
  }
  open();
  if (seed) { lastMsg = 'Loaded ' + seed.length + ' images from the page you came from, all ticked. Click Download ZIP.'; updateCounts(); }
})();
