/* ============================================================
 * 学习笔记 · FOLIO Reader
 * - Markdown 实时渲染 + KaTeX 分批渲染（目录秒开，不阻塞）
 * - 代码高亮与复制 / 全文跨文档搜索 / 字号调节
 * ============================================================ */
(() => {
'use strict';

const DOCS = [
  {
    path: '仿真基础入门/仿真基础入门_重构版.md',
    title: '仿真基础入门（理论）', tag: 'RL & SIM',
    desc: '从 MDP / POMDP 到 PPO、模仿学习、世界模型与 Sim-to-Real 的完整理论链路',
    icon: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none"><path d="M3.5 4.5A1.5 1.5 0 0 1 5 3h10a1.5 1.5 0 0 1 1.5 1.5v12A1.5 1.5 0 0 1 15 18H5a1.5 1.5 0 0 1-1.5-1.5v-12Z" stroke="currentColor" stroke-width="1.5"/><path d="M6.5 7h7M6.5 10h7M6.5 13h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  },
  {
    path: '训练框架分析/训练框架分析.md',
    title: '训练框架分析', tag: 'FRAMEWORKS',
    desc: '拆解 HIMLoco、DreamWaQ、SuperMimic、AME-2、MGDP 等真实运控框架',
    icon: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none"><rect x="3" y="3" width="14" height="14" rx="2.5" stroke="currentColor" stroke-width="1.5"/><rect x="7" y="7" width="6" height="6" rx="1" stroke="currentColor" stroke-width="1.3"/><path d="M7 1v2M13 1v2M7 17v2M13 17v2M1 7h2M1 13h2M17 7h2M17 13h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  },
  {
    path: '计算机视觉/计算机视觉.md',
    title: '计算机视觉', tag: 'VISION',
    desc: '从像素与卷积出发，覆盖检测、分割、多视图几何与工程实践',
    icon: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none"><path d="M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5-8-5.5-8-5.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="10" cy="10" r="2.6" stroke="currentColor" stroke-width="1.5"/></svg>',
  },
  {
    path: 'ROS2/ROS2.md',
    title: 'ROS2', tag: 'MIDDLEWARE',
    desc: '一次 publish() 底层发生了什么：DDS、RTPS、CDR 与网络链路',
    icon: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none"><circle cx="5" cy="5" r="2.2" stroke="currentColor" stroke-width="1.5"/><circle cx="15" cy="5" r="2.2" stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="15" r="2.2" stroke="currentColor" stroke-width="1.5"/><path d="M7 6l5 6M13 6l-2 6M7.2 5h5.6" stroke="currentColor" stroke-width="1.4"/></svg>',
  },
];
const DEFAULT_DOC = DOCS[0].path;

const $ = id => document.getElementById(id);
const el = {
  docList: $('doc-list'), docCount: $('docCount'), toc: $('toc'),
  body: $('markdown-body'), loading: $('loading'), loadingText: $('loading-text'),
  progress: $('progress-bar'), docTitle: $('docTitle'), crumbDoc: $('crumbDoc'),
  docMeta: $('docMeta'), pager: $('pager'),
  sidebar: $('sidebar'), overlay: $('overlay'), menuToggle: $('menu-toggle'),
  tocFilter: $('tocFilter'), backToTop: $('back-to-top'),
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let currentDoc = null;
let isRendering = false;
let pendingAnchor = '';
let tocItems = [], headingTops = [], tocLinks = [];
let lastActiveId = '', scrollTicking = false, scrollGeneration = 0;
let mathToken = 0; // 用于取消前一篇文档未完成的公式渲染

/* ───────── 主题 & 字号 ───────── */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('learn-theme', theme); } catch {}
}
(function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('learn-theme'); } catch {}
  applyTheme(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
})();
function toggleTheme() {
  applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
}
$('theme-toggle')?.addEventListener('click', toggleTheme);
$('theme-toggle-mobile')?.addEventListener('click', toggleTheme);

let fontSize = 16;
try { fontSize = parseInt(localStorage.getItem('notes-font') || '16', 10) || 16; } catch {}
function applyFont(px) {
  fontSize = Math.max(14, Math.min(20, px));
  document.documentElement.style.setProperty('--body-size', fontSize + 'px');
  try { localStorage.setItem('notes-font', String(fontSize)); } catch {}
  measureHeadings();
}
applyFont(fontSize);
$('fontMinus')?.addEventListener('click', () => applyFont(fontSize - 1));
$('fontPlus')?.addEventListener('click', () => applyFont(fontSize + 1));

/* ───────── 状态 ───────── */

if (window.marked) marked.setOptions({ gfm: true, breaks: false });

function headingId(text, level) {
  return String(text)
    .replace(/<[^>]+>/g, '')
    .replace(/[^\w一-龥\- ]/g, '')
    .trim().replace(/\s+/g, '-').toLowerCase() || `section-${level}`;
}
function stripInlineMd(t) {
  return t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '').trim();
}

if (window.marked && marked.Renderer) {
  const renderer = new marked.Renderer();
  renderer.heading = function (text, level, raw) {
    const cls = level === 1 ? ' class="doc-h1-skip"' : '';
    const id = headingId(stripInlineMd(raw || text), level);
    return `<h${level}${cls} id="${esc(id)}">${text}</h${level}>`;
  };
  marked.setOptions({ renderer });
}

/* ───────── 路由 ───────── */
function parseHash() {
  let raw = '';
  try { raw = decodeURIComponent(location.hash.replace(/^#/, '')); } catch {}
  if (!raw) return { path: DEFAULT_DOC, anchor: '' };
  const i = raw.indexOf('|');
  if (i !== -1) return { path: raw.slice(0, i), anchor: raw.slice(i + 1) };
  const looksLikeDoc = raw.includes('/') || raw.endsWith('.md') || DOCS.some(d => d.path === raw);
  if (!looksLikeDoc) return { path: currentDoc || DEFAULT_DOC, anchor: raw };
  return { path: raw, anchor: '' };
}
function makeHash(path, anchor) {
  return '#' + encodeURIComponent(anchor ? `${path}|${anchor}` : path);
}
window.addEventListener('hashchange', loadFromHash);

/* ───────── 文档列表 & 翻页 ───────── */
function renderDocList() {
  // 文档列表 + 翻页卡片
  if (el.docCount) el.docCount.textContent = DOCS.length;
  el.docList.innerHTML = DOCS.map((d, i) =>
    `<button type="button" class="doc-item ${d.path === currentDoc ? 'active' : ''}" data-path="${esc(d.path)}" aria-current="${d.path === currentDoc ? 'page' : 'false'}">${d.icon}<span>${esc(d.title)}</span></button>`
  ).join('');
  el.docList.querySelectorAll('.doc-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.path;
      closeSidebar();
      if (p === currentDoc) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      location.hash = makeHash(p, '');
    });
  });

}

function renderPager() {
  const idx = DOCS.findIndex(d => d.path === currentDoc);
  const prev = DOCS[idx - 1], next = DOCS[idx + 1];
  el.pager.innerHTML =
    (prev ? `<a class="pager-card" href="${makeHash(prev.path, '')}"><span class="dir">← 上一篇</span><span class="title">${esc(prev.title)}</span></a>`
          : '<div class="pager-card disabled"></div>') +
    (next ? `<a class="pager-card next" href="${makeHash(next.path, '')}"><span class="dir">下一篇 →</span><span class="title">${esc(next.title)}</span></a>`
          : '<div class="pager-card disabled"></div>');
}

function estimateMinutes(md) {
  const cn = (md.match(/[一-龥]/g) || []).length;
  const words = (md.replace(/[一-龥]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  return Math.max(1, Math.round(cn / 450 + words / 200));
}
function updateHead(meta, md) {
  const lines = md.split('\n').length;
  el.docTitle.textContent = meta.title;
  document.title = `${meta.title} · 学习笔记`;
  el.crumbDoc.textContent = meta.tag;
  el.docMeta.innerHTML = `<span>${meta.tag}</span><span>${lines.toLocaleString()} 行</span><span>约 ${estimateMinutes(md)} 分钟阅读</span><span>${esc(meta.desc.slice(0, 46))}…</span>`;
}

/* ───────── 数学保护 & 分批 KaTeX ───────── */
function protectMath(md) {
  const formulas = [];
  const stash = raw => {
    const display = raw.startsWith('$$');
    formulas.push({ tex: display ? raw.slice(2, -2) : raw.slice(1, -1), display });
    return '\uE000' + (formulas.length - 1) + '\uE001';
  };
  // 代码块之外才保护公式（避免 bash 里的 $ 被误判）
  const fenceRe = /(```[\s\S]*?```|~~~[\s\S]*?~~~)/g;
  const parts = md.split(fenceRe);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i]
      .replace(/\$\$[\s\S]+?\$\$/g, stash)
      .replace(/\$[^\n$]+?\$/g, stash);
  }
  return { text: parts.join(''), formulas };
}

function mountMathSlots(body) {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const jobs = [];
  for (const node of nodes) {
    const data = node.data;
    if (data.indexOf('\uE000') === -1) continue;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    const re = /\uE000(\d+)\uE001/g;
    while ((m = re.exec(data))) {
      if (m.index > last) frag.appendChild(document.createTextNode(data.slice(last, m.index)));
      const slot = document.createElement('span');
      slot.className = 'math-slot';
      frag.appendChild(slot);
      jobs.push({ slot, idx: Number(m[1]) });
      last = m.index + m[0].length;
    }
    if (last < data.length) frag.appendChild(document.createTextNode(data.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
  return jobs;
}

function renderMathBatches(formulas, myToken) {
  if (!window.katex) return;
  // 分批渲染：每帧约 55 个公式，保证目录与首屏立即可交互
  let start = 0;
  const totalJobs = window.__mathJobs || [];
  function batch() {
    if (myToken !== mathToken) return;
    const end = Math.min(totalJobs.length, start + 55);
    for (; start < end; start++) {
      const job = totalJobs[start];
      const f = formulas[job.idx];
      if (!f || !job.slot.isConnected) continue;
      try { window.katex.render(f.tex, job.slot, { displayMode: f.display, throwOnError: false }); }
      catch { job.slot.textContent = f.tex; }
    }
    if (start < totalJobs.length) setTimeout(batch, 0);
    else setTimeout(() => { measureHeadings(); highlightToc(); }, 150);
  }
  setTimeout(batch, 0);
}

/* ───────── 渲染 Markdown & 代码块增强 ───────── */
function renderMarkdown(md) {
  const { text, formulas } = protectMath(md);
  const rawHtml = marked.parse(text);
  const clean = DOMPurify.sanitize(rawHtml, { ADD_ATTR: ['target', 'rel', 'id', 'name'] });
  el.body.innerHTML = clean;
  el.body.setAttribute('aria-busy', 'false');

  // 外链新窗口
  el.body.querySelectorAll('a[href^="http"]').forEach(a => {
    if (a.host !== location.host) { a.target = '_blank'; a.rel = 'noopener'; }
  });

  // 代码块：语言栏 + 复制按钮 + 高亮
  el.body.querySelectorAll('pre > code').forEach(code => {
    const pre = code.parentElement;
    const cls = [...code.classList].find(c => c.startsWith('language-')) || '';
    const lang = cls.replace('language-', '') || 'text';
    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.innerHTML = `<div class="code-bar"><span>${esc(lang === 'text' ? 'CODE' : lang)}</span><button class="copy-code" type="button">复制</button></div>`;
    wrap.appendChild(pre);
    code.dataset.raw = code.textContent || '';
    if (window.hljs && lang !== 'text') {
      code.classList.add('language-' + lang);
      try { window.hljs.highlightElement(code); } catch {}
    }
  });

  // 标题锚点 # 与目录 id 去重
  const seenIds = new Map();
  el.body.querySelectorAll('h2, h3, h4').forEach(h => {
    let id = h.id || headingId(h.textContent, Number(h.tagName[1]));
    if (seenIds.has(id)) { const n = seenIds.get(id) + 1; seenIds.set(id, n); id = `${id}-${n}`; }
    else seenIds.set(id, 1);
    h.id = id;
    const a = document.createElement('a');
    a.className = 'h-anchor'; a.href = makeHash(currentDoc, id); a.dataset.anchor = id;
    a.textContent = '#'; a.setAttribute('aria-label', '复制本节链接');
    h.appendChild(a);
  });

  // 折叠文档内手写的「## 目录」列表，避免首屏全是重复链接
  el.body.querySelectorAll('h2').forEach(h => {
    if (h.textContent.replace('#', '').trim() !== '目录') return;
    let next = h.nextElementSibling;
    while (next && next.tagName === 'P' && !next.textContent.trim()) next = next.nextElementSibling;
    if (next && next.tagName === 'UL') {
      const itemsCount = next.querySelectorAll('li').length;
      const det = document.createElement('details');
      det.className = 'md-toc-box';
      const summary = document.createElement('summary');
      summary.innerHTML = `<span>展开文内目录速览（${itemsCount} 项）</span><span class="mono">点击展开 / 收起 · 左侧目录可直接跳转</span>`;
      const inner = document.createElement('div');
      inner.className = 'md-toc-inner';
      h.parentNode.insertBefore(det, next);
      inner.appendChild(next);
      det.append(summary, inner);
    }
  });

  // 还原数学槽位（异步分批渲染）
  const jobs = mountMathSlots(el.body);
  window.__mathJobs = jobs;
  const myToken = ++mathToken;
  renderMathBatches(formulas, myToken);
}

// 事件委托：代码复制、锚点跳转、正文内目录链接
document.addEventListener('click', e => {
  const copyBtn = e.target.closest('.copy-code');
  if (copyBtn) {
    const code = copyBtn.closest('.code-block')?.querySelector('pre code');
    if (!code) return;
    copyText(code.dataset.raw ?? code.textContent, copyBtn);
    return;
  }
  const anchorA = e.target.closest('a.h-anchor');
  if (anchorA) {
    e.preventDefault();
    copyText(location.origin + location.pathname + makeHash(currentDoc, anchorA.dataset.anchor), null);
    history.replaceState(null, '', makeHash(currentDoc, anchorA.dataset.anchor));
    toast('本节链接已复制');
    return;
  }
  const link = e.target.closest('#markdown-body a[href^="#"]');
  if (link) {
    const rawHref = link.getAttribute('href') || '';
    const id = safeDecode(rawHref.slice(1));
    if (id && document.getElementById(id)) {
      e.preventDefault();
      if (isRendering) pendingAnchor = id; else goToAnchor(id);
    }
  }
});
function safeDecode(s) { try { return decodeURIComponent(s); } catch { return s; } }
function copyText(text, btn) {
  const done = () => { if (btn) { btn.textContent = '已复制 ✓'; btn.classList.add('copied'); setTimeout(() => { btn.textContent = '复制'; btn.classList.remove('copied'); }, 1800); } };
  if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done)); }
  else fallbackCopy(text, done);
}
function fallbackCopy(text, cb) {
  const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
  document.body.append(ta); ta.select();
  try { document.execCommand('copy'); cb(); } catch {} ta.remove();
}

/* ───────── 目录树 ───────── */
let tocRows = [], rowById = {}, expanded = new Set();

function inferLevel(text, tagLevel) {
  const m = text.match(/^(\d+(?:\.\d+)+)\.?\s/) || text.match(/^(\d+)\.\s/);
  if (m) return Math.min(m[1].split('.').length, 4);
  return tagLevel;
}
function ancestorsOf(id) {
  const chain = [];
  let p = rowById[id]?.parent;
  while (p) { chain.push(p); p = rowById[p]?.parent; }
  return chain;
}
function refreshToc() {
  const q = (el.tocFilter?.value || '').trim().toLowerCase();
  tocRows.forEach(r => {
    if (!r.el) return;
    let visible;
    if (q) {
      visible = r.text.toLowerCase().includes(q) ||
        tocRows.some(c => c.text.toLowerCase().includes(q) && ancestorsOf(c.id).includes(r.id));
    } else {
      visible = !r.parent || ancestorsOf(r.id).every(a => expanded.has(a));
    }
    r.el.classList.toggle('hidden', !visible);
    const arrow = r.el.querySelector('.toc-arrow:not(.placeholder)');
    if (arrow) arrow.classList.toggle('open', q ? true : expanded.has(r.id));
  });
}
function toggleNode(id) { expanded.has(id) ? expanded.delete(id) : expanded.add(id); refreshToc(); }
function expandNode(id) { ancestorsOf(id).forEach(a => expanded.add(a)); refreshToc(); }

function buildToc() {
  tocItems = [...el.body.querySelectorAll('h2, h3, h4')].filter(h => h.textContent.replace('#', '').trim() !== '目录');
  expanded = new Set();
  tocRows = tocItems.map((h, i) => {
    const label = h.cloneNode(true);
    label.querySelectorAll('.h-anchor, .katex-mathml').forEach(n => n.remove());
    label.querySelectorAll('.math-slot').forEach(n => n.remove());
    const text = (label.textContent || '').replace(/\s+/g, ' ').trim() || h.textContent.trim();
    const level = inferLevel(text, Number(h.tagName[1]));
    return { id: h.id, level, text, parent: null, el: null };
  });

  const stack = {};
  tocRows.forEach(r => {
    for (let l = r.level - 1; l >= 1; l--) { if (stack[l]) { r.parent = stack[l]; break; } }
    stack[r.level] = r.id;
    for (let l = r.level + 1; l <= 4; l++) delete stack[l];
  });
  rowById = Object.fromEntries(tocRows.map(r => [r.id, r]));
  const hasChildren = new Set(tocRows.filter(r => r.parent).map(r => r.parent));

  // 默认展开到第二层，深层按需展开
  const lvl1 = tocRows.filter(r => r.level <= 1 || !r.parent);
  lvl1.forEach(r => expanded.add(r.id));

  el.toc.innerHTML = tocRows.length ? tocRows.map(r => {
    const arrow = hasChildren.has(r.id) ? `<span class="toc-arrow" title="展开/折叠">▸</span>` : `<span class="toc-arrow placeholder"></span>`;
    return `<div class="toc-row lvl-${r.level}" data-id="${esc(r.id)}">
      <a href="${esc(makeHash(currentDoc, r.id))}" class="toc-link" data-id="${esc(r.id)}" title="${esc(r.text)}">${esc(r.text)}</a>${arrow}</div>`;
  }).join('') : '<div class="toc-empty">本文暂无小标题</div>';

  el.toc.querySelectorAll('.toc-row').forEach(row => {
    const r = rowById[row.dataset.id];
    if (r) r.el = row;
    row.querySelector('.toc-arrow:not(.placeholder)')?.addEventListener('click', e => {
      e.stopPropagation(); toggleNode(row.dataset.id);
    });
    row.querySelector('a').addEventListener('click', e => {
      e.preventDefault();
      expandNode(row.dataset.id);
      if (isRendering) pendingAnchor = row.dataset.id; else goToAnchor(row.dataset.id);
    });
  });

  tocLinks = [...el.toc.querySelectorAll('a')].map(a => ({ el: a, id: a.dataset.id }));
  lastActiveId = '';
  refreshToc();
}

el.tocFilter?.addEventListener('input', refreshToc);
$('tocExpand')?.addEventListener('click', () => { tocRows.forEach(r => expanded.add(r.id)); refreshToc(); });
$('tocCollapse')?.addEventListener('click', () => { expanded.clear(); tocRows.filter(r => !r.parent || r.level <= 1).forEach(r => expanded.add(r.id)); refreshToc(); });

function measureHeadings() {
  const y = window.scrollY;
  headingTops = tocItems.map(h => h.getBoundingClientRect().top + y);
}
const fontsReady = () => (document.fonts?.ready ? document.fonts.ready.catch(() => {}) : Promise.resolve());

function scrollToHeading(id) {
  measureHeadings();
  const idx = tocItems.findIndex(h => h.id === id);
  if (idx >= 0) { window.scrollTo({ top: Math.max(0, headingTops[idx] - 32), behavior: 'auto' }); return true; }
  const target = document.getElementById(id);
  if (target) { target.scrollIntoView({ behavior: 'auto', block: 'start' }); window.scrollBy(0, -32); return true; }
  return false;
}
function goToAnchor(id) {
  history.replaceState(null, '', makeHash(currentDoc, id));
  const myGen = ++scrollGeneration;
  scrollToHeading(id);
  highlightToc();
  fontsReady().then(() => {
    setTimeout(() => { if (myGen === scrollGeneration) scrollToHeading(id); }, 450);
  });
  closeSidebar();
}

function highlightToc() {
  if (!tocItems.length) return;
  measureHeadings();
  const y = window.scrollY + 140;
  let idx = -1;
  for (let i = 0; i < headingTops.length; i++) { if (headingTops[i] <= y) idx = i; else break; }
  const activeId = idx >= 0 ? tocItems[idx].id : '';
  tocLinks.forEach(l => l.el.classList.toggle('active', l.id === activeId));
  if (activeId && activeId !== lastActiveId) {
    lastActiveId = activeId;
    const activeLink = tocLinks.find(l => l.id === activeId)?.el;
    if (!el.tocFilter?.value) expandNode(activeId);
    activeLink?.scrollIntoView({ block: 'nearest' });
  }
}

/* ───────── 加载文档 ───────── */
async function loadFromHash() {
  const { path, anchor } = parseHash();
  const docPath = DOCS.some(d => d.path === path) ? path : DEFAULT_DOC;
  currentDoc = docPath;
  const myToken = ++mathToken;
  isRendering = true;
  renderDocList();
  renderPager();

  el.loading.hidden = false; el.loading.classList.remove('error');
  el.loadingText.textContent = '正在读取文档…';
  el.body.innerHTML = '';
  el.toc.innerHTML = '<div class="toc-empty">正在生成目录…</div>';
  tocLinks = []; headingTops = []; tocItems = [];
  window.scrollTo({ top: 0 });

  try {
    const meta = DOCS.find(d => d.path === docPath) || DOCS[0];
    const res = await fetch(encodeURI(docPath));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const md = await res.text();
    if (myToken !== mathToken) return; // 已被更新的加载覆盖

    el.loadingText.textContent = '正在排版…';
    renderMarkdown(md);
    buildToc();
    updateHead(meta, md);

    el.loading.hidden = true;
    isRendering = false;
    const targetAnchor = pendingAnchor || anchor;
    pendingAnchor = '';
    if (targetAnchor) goToAnchor(targetAnchor);
    else { window.scrollTo({ top: 0 }); updateProgress(); }
    const flash = sessionStorage.getItem('notes-flash');
    if (flash) { sessionStorage.removeItem('notes-flash'); setTimeout(() => jumpAndFlash(flash), 650); }
  } catch (err) {
    if (myToken !== mathToken) return;
    isRendering = false;
    el.loading.classList.add('error');
    el.loadingText.textContent = `加载失败：${err.message}（请通过本地服务器或 GitHub Pages 打开，不要用 file://）`;
  }
}


function updateProgress() {
  const h = document.documentElement;
  const max = h.scrollHeight - h.clientHeight;
  el.progress.style.width = (max > 0 ? (h.scrollTop / max) * 100 : 0) + '%';
  el.backToTop.classList.toggle('show', h.scrollTop > 320);
  highlightToc();
}
window.addEventListener('scroll', () => {
  if (scrollTicking) return;
  scrollTicking = true;
  requestAnimationFrame(() => { updateProgress(); scrollTicking = false; });
}, { passive: true });
window.addEventListener('resize', () => { measureHeadings(); highlightToc(); }, { passive: true });
if ('ResizeObserver' in window) {
  let resizeTimer = null;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { measureHeadings(); highlightToc(); }, 120);
  }).observe(el.body);
}
el.backToTop?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

function closeSidebar() { el.sidebar.classList.remove('open'); el.overlay.classList.remove('show'); }
el.menuToggle?.addEventListener('click', () => { el.sidebar.classList.toggle('open'); el.overlay.classList.toggle('show', el.sidebar.classList.contains('open')); });
el.overlay?.addEventListener('click', closeSidebar);

/* ───────── 全文跨文档搜索 ───────── */
const DOC_INDEX = new Map(); // path -> { text, headings: [{text, id, level}], paras: [string] }
let indexBuilt = false;

function buildDocIndex(path, md) {
  const headings = [];
  const seen = new Map();
  const lines = md.split('\n');
  const paras = [];
  let inFence = false, buf = [];
  const flush = () => {
    if (buf.length) {
      const t = stripInlineMd(buf.join(' ')).replace(/\$\$|\$/g, '');
      if (t.length >= 8) paras.push(t);
      buf = [];
    }
  };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { flush(); inFence = !inFence; continue; }
    if (inFence) continue;
    const m = line.match(/^(#{2,4})\s+(.+)$/);
    if (m) {
      flush();
      const text = stripInlineMd(m[2]);
      let id = headingId(text, m[1].length);
      if (seen.has(id)) { const n = seen.get(id) + 1; seen.set(id, n); id = `${id}-${n}`; } else seen.set(id, 1);
      headings.push({ text, id, level: m[1].length });
      continue;
    }
    if (!line.trim() || /^---+\s*$/.test(line)) flush();
    else buf.push(line.trim());
  }
  flush();
  DOC_INDEX.set(path, { headings, paras });
}

async function ensureIndex() {
  if (indexBuilt) return;
  indexBuilt = true; // 防并发重复拉取
  await Promise.all(DOCS.map(async d => {
    if (DOC_INDEX.has(d.path)) return;
    try {
      const r = await fetch(encodeURI(d.path));
      if (r.ok) buildDocIndex(d.path, await r.text());
    } catch {}
  }));
}
// 空闲时预拉取全部文档索引
setTimeout(() => { ensureIndex().catch(() => {}); }, 1500);

let smItems = [], smActive = 0, smOpen = false;
const smModal = $('searchModal'), smMask = $('searchMask'), smInput = $('globalSearch'), smList = $('searchResults');

function openSearch() {
  smOpen = true;
  smModal.hidden = false; smMask.hidden = false;
  document.body.style.overflow = 'hidden';
  smInput.value = '';
  renderSearchResults('');
  requestAnimationFrame(() => smInput.focus());
  ensureIndex().then(() => { if (smOpen) { renderSearchResults(smInput.value); const h = document.querySelector('.sm-hint'); if (h) h.textContent = '索引已就绪 · 全库可搜'; } });
}
function closeSearch() {
  if (!smOpen) return;
  smOpen = false; smModal.hidden = true; smMask.hidden = true;
  document.body.style.overflow = '';
}
function highlightMatch(text, q) {
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return esc(text);
  return esc(text.slice(0, idx)) + '<mark>' + esc(text.slice(idx, idx + q.length)) + '</mark>' + esc(text.slice(idx + q.length));
}
function renderSearchResults(q) {
  smItems = []; let html = '';
  const query = q.trim().toLowerCase();
  if (!query) {
    html += '<div class="sm-group">快捷跳转 · DOCS</div>';
    DOCS.forEach(d => {
      const i = smItems.length;
      smItems.push({ run: () => { closeSearch(); if (d.path !== currentDoc) location.hash = makeHash(d.path, ''); else window.scrollTo({ top: 0, behavior: 'smooth' }); } });
      html += `<div class="sm-item" data-i="${i}" role="option"><div class="sm-title">${esc(d.title)}</div><div class="sm-snip">${esc(d.desc)}</div></div>`;
    });
    const j = smItems.length;
    smItems.push({ run: () => { closeSearch(); toggleTheme(); } });
    html += `<div class="sm-item" data-i="${j}" role="option"><div class="sm-title">切换深浅色主题</div><div class="sm-snip">切换浅色 / 深色阅读模式</div></div>`;
  } else {
    const terms = query.split(/\s+/).filter(Boolean);
    const headHits = [], bodyHits = [];
    for (const d of DOCS) {
      const data = DOC_INDEX.get(d.path);
      if (!data) continue;
      for (const h of data.headings) {
        if (terms.every(t => h.text.toLowerCase().includes(t))) {
          headHits.push({ doc: d, title: h.text, id: h.id, isHead: true });
        }
      }
      let cnt = 0;
      for (const p of data.paras) {
        if (terms.every(t => p.toLowerCase().includes(t))) {
          bodyHits.push({ doc: d, snipHtml: buildSnippet(p, terms), anchorText: p.slice(0, 28), isHead: false });
          if (++cnt >= 3) break;
        }
      }
    }
    const all = [...headHits.slice(0, 10), ...bodyHits.slice(0, 16)];
    all.slice(0, 24).forEach(r => {
      const i = smItems.length;
      smItems.push({ run: () => jumpToResult(r) });
      const titleHtml = r.isHead ? highlightMatch(r.title, terms[0]) : `${highlightMatch(r.doc.title, query)} · 正文`;
      html += `<div class="sm-item" data-i="${i}" role="option">
        <div class="sm-title">${r.isHead ? '<span class="sm-tag">标题</span>' : '<span class="sm-tag">正文</span>'}${titleHtml}</div>
        <div class="sm-snip">${r.isHead ? esc(r.doc.title) : r.snipHtml}</div>
      </div>`;
    });
    if (!all.length) html = `<div class="sm-empty">没有找到「${esc(q)}」相关的内容${indexBuilt ? '' : '（索引加载中，可稍后再试）'}</div>`;
  }
  smList.innerHTML = html;
  smActive = 0; updateSmActive();
  smList.querySelectorAll('.sm-item').forEach(item => {
    item.addEventListener('mousemove', () => { smActive = Number(item.dataset.i); updateSmActive(); });
    item.addEventListener('click', () => smItems[Number(item.dataset.i)]?.run());
  });
}
function buildSnippet(p, terms) {
  const lower = p.toLowerCase();
  let pos = 0;
  for (const t of terms) { const i = lower.indexOf(t); if (i !== -1) { pos = Math.max(0, i - 32); break; } }
  const slice = (pos > 0 ? '…' : '') + p.slice(pos, pos + 160) + (pos + 160 < p.length ? '…' : '');
  let html = esc(slice);
  for (const t of terms) {
    try { html = html.replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`); } catch {}
  }
  return html;
}
function jumpToResult(r) {
  closeSearch();
  const key = r.anchorText || r.title || '';
  if (r.isHead) {
    if (r.doc.path === currentDoc) goToAnchor(r.id);
    else { sessionStorage.setItem('notes-flash', key); location.hash = makeHash(r.doc.path, ''); }
  } else {
    if (r.doc.path === currentDoc) jumpAndFlash(key);
    else { sessionStorage.setItem('notes-flash', key); location.hash = makeHash(r.doc.path, ''); }
  }
}
function jumpAndFlash(snippetKey) {
  if (!snippetKey) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  const key = snippetKey.slice(0, 18).toLowerCase();
  const walker = document.createTreeWalker(el.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.parentElement.closest('pre, code, .katex')) continue;
    if (node.nodeValue.toLowerCase().includes(key)) {
      const block = node.parentElement.closest('p, li, blockquote') || node.parentElement;
      block.style.transition = 'background-color 1.2s ease, box-shadow 1.2s ease';
      block.style.backgroundColor = 'var(--accent-soft)';
      block.style.boxShadow = '0 0 0 8px var(--accent-soft)';
      block.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => { block.style.backgroundColor = 'transparent'; block.style.boxShadow = 'none'; }, 2600);
      return;
    }
  }
}
let smLastQuery = '';
smInput.addEventListener('input', () => { smLastQuery = smInput.value; renderSearchResults(smInput.value); });
smInput.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); smActive = Math.min(smItems.length - 1, smActive + 1); updateSmActive(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); smActive = Math.max(0, smActive - 1); updateSmActive(); }
  else if (e.key === 'Enter') { e.preventDefault(); smItems[smActive]?.run(); }
});
function updateSmActive() {
  smList.querySelectorAll('.sm-item').forEach(elm => elm.classList.toggle('active', Number(elm.dataset.i) === smActive));
  smList.querySelector('.sm-item.active')?.scrollIntoView({ block: 'nearest' });
}
$('searchBtn')?.addEventListener('click', openSearch);
$('search-btn-mobile')?.addEventListener('click', openSearch);
smMask?.addEventListener('click', closeSearch);
window.addEventListener('keydown', e => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); smOpen ? closeSearch() : openSearch(); }
  else if (e.key === '/' && !typing && !smOpen) { e.preventDefault(); openSearch(); }
  else if (e.key === 'Escape') { if (smOpen) closeSearch(); else closeSidebar(); }
});

/* ───────── 启动 ───────── */
if (!location.hash) history.replaceState(null, '', makeHash(DEFAULT_DOC, ''));
loadFromHash();
})();
