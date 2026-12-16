/* ============================================================
 * 学习笔记站点逻辑
 * - 纯前端，无构建步骤：直接读取仓库里的 .md 并在浏览器渲染
 * - 文档列表从 DOCS 清单读取（见下方），也可自动探测
 * ============================================================ */

// ---------- 文档清单 ----------
// 想新增笔记：在这里加一行，或者把 AUTO_DISCOVER 打开并维护 docs-index.json。
const DOCS = [
  { path: "仿真基础入门/仿真基础入门_重构版.md", title: "仿真基础入门（理论）", icon: "📘" },
  { path: "训练框架分析/训练框架分析.md", title: "训练框架分析", icon: "🛠️" },
  { path: "计算机视觉/计算机视觉.md", title: "计算机视觉", icon: "👁️" },
  { path: "ROS2/ROS2.md", title: "ROS2", icon: "🧩" },
];

const DEFAULT_DOC = DOCS[0].path;

// ---------- DOM ----------
const el = {
  docList: document.getElementById("doc-list"),
  toc: document.getElementById("toc"),
  body: document.getElementById("markdown-body"),
  loading: document.getElementById("loading"),
  loadingBar: document.getElementById("loading-bar-inner"),
  loadingTrackBar: document.getElementById("loading-bar"),
  loadingText: document.getElementById("loading-text"),
  progress: document.getElementById("progress-bar"),
  search: document.getElementById("search"),
  backToTop: document.getElementById("back-to-top"),
  sidebar: document.getElementById("sidebar"),
  overlay: document.getElementById("overlay"),
  menuToggle: document.getElementById("menu-toggle"),
  themeBtn: document.getElementById("theme-toggle"),
  themeBtnMobile: document.getElementById("theme-toggle-mobile"),
};

// ---------- 状态 ----------
let currentDoc = null;
let tocItems = [];
let isRendering = false;
let pendingAnchor = "";
let headingTops = [];   // 标题的文档绝对位置缓存
let tocLinks = [];      // 目录 <a> 引用缓存
let lastActiveId = "";
let scrollTicking = false;
let scrollGeneration = 0;  // 防止字体就绪后的校正覆盖用户后续点击

function measureHeadings() {
  const y = window.scrollY;
  headingTops = tocItems.map(h => h.getBoundingClientRect().top + y);
}
function fontsReady() {
  return (document.fonts && document.fonts.ready) ? document.fonts.ready.catch(() => {}) : Promise.resolve();
}

// ---------- Markdown 配置 ----------
if (window.marked) {
  marked.setOptions({ gfm: true, breaks: false });
}

// 自定义 heading id（供目录跳转）
function headingId(text, level) {
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/[^\w\u4e00-\u9fa5\- ]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase() || `section-${level}`;
}

const renderer = new marked.Renderer();
renderer.heading = function (text, level, raw) {
  const id = headingId(raw || text, level);
  return `<h${level} id="${id}">${text}</h${level}>`;
};
if (window.marked) marked.setOptions({ renderer });

// ---------- 主题 ----------
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("learn-theme", theme);
}
(function initTheme() {
  const saved = localStorage.getItem("learn-theme");
  const theme = saved || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  applyTheme(theme);
})();
function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme");
  applyTheme(cur === "dark" ? "light" : "dark");
}
el.themeBtn?.addEventListener("click", toggleTheme);
el.themeBtnMobile?.addEventListener("click", toggleTheme);

// ---------- 路由 hash：#<docPath>|<anchor> ----------
function parseHash() {
  const raw = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (!raw) return { path: DEFAULT_DOC, anchor: "" };
  const i = raw.indexOf("|");
  if (i !== -1) return { path: raw.slice(0, i), anchor: raw.slice(i + 1) };
  // 正文里的目录链接是纯锚点（如 #31-世界模型），不含 "/" 也不以 .md 结尾。
  // 这种要当成【当前文档的 anchor】，否则会被误判为文档路径并回退到首页 → 弹回顶部。
  const looksLikeDoc = raw.includes("/") || raw.endsWith(".md") || DOCS.some(d => d.path === raw);
  if (!looksLikeDoc) return { path: currentDoc || DEFAULT_DOC, anchor: raw };
  return { path: raw, anchor: "" };
}
function makeHash(path, anchor) {
  return "#" + encodeURIComponent(anchor ? `${path}|${anchor}` : path);
}

window.addEventListener("hashchange", loadFromHash);

// ---------- 加载文档列表 ----------
function renderDocList() {
  el.docList.innerHTML = DOCS.map((d) => `
    <div class="doc-item ${d.path === currentDoc ? "active" : ""}" data-path="${d.path}">
      <span class="doc-icon">${d.icon || "📄"}</span>
      <span>${d.title}</span>
    </div>`).join("");

  el.docList.querySelectorAll(".doc-item").forEach((item) => {
    item.addEventListener("click", () => {
      location.hash = makeHash(item.dataset.path, "");
      closeSidebar();
    });
  });
}

// ---------- 加载 Markdown ----------
function setLoading(pct, text) {
  if (el.loadingBar) el.loadingBar.style.width = pct + "%";
  if (el.loadingTrackBar) el.loadingTrackBar.style.width = pct + "%";
  if (el.loadingText) el.loadingText.textContent = text;
}
function showLoading(text = "正在加载笔记…") {
  if (!el.loading) return;
  document.body.classList.add("is-loading");
  el.loading.hidden = false;
  el.loading.classList.remove("done");
  setLoading(6, text);
}
function hideLoading() {
  if (!el.loading) return;
  setLoading(100, "加载完成");
  el.loading.classList.add("done");
  setTimeout(() => {
    el.loading.hidden = true;
    document.body.classList.remove("is-loading");
  }, 260);
}
function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

async function loadFromHash() {
  const { path, anchor } = parseHash();
  let docPath = path;
  if (!DOCS.some((d) => d.path === docPath)) docPath = DEFAULT_DOC;
  currentDoc = docPath;
  pendingAnchor = anchor;

  showLoading("正在读取笔记…");
  el.body.innerHTML = "";
  renderDocList();
  isRendering = true;

  try {
    const res = await fetch(docPath + "?t=" + Date.now());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    setLoading(38, "正在解析 Markdown…");
    await nextPaint();

    const md = await res.text();
    setLoading(48, "正在渲染正文…");
    await nextPaint();

    renderMarkdown(md);
    setLoading(82, "正在生成目录…");
    await nextPaint();

    buildToc();
    setLoading(100, "加载完成");
    await nextPaint();

    hideLoading();
    isRendering = false;

    // 不阻塞等待字体：先按当前布局定位，字体就绪后再校正
    measureHeadings();
    const targetAnchor = pendingAnchor || anchor;
    pendingAnchor = "";
    if (targetAnchor) {
      goToAnchor(targetAnchor);
    } else {
      window.scrollTo({ top: 0 });
    }
    updateProgress();
  } catch (err) {
    isRendering = false;
    if (el.loadingText) el.loadingText.textContent = `加载失败：${err.message}。请确认通过本地服务器或 GitHub Pages 打开（不要用 file:// 直接打开）。`;
    if (el.loadingBar) el.loadingBar.style.width = "100%";
    if (el.loadingTrackBar) el.loadingTrackBar.style.width = "100%";
    el.loading.classList.add("error");
    el.loading.hidden = false;
  }
}

// ---------- 渲染 Markdown ----------
function renderMarkdown(md) {
  // 关键：先把 LaTeX 公式替换成占位符，避免 marked 把 _、*、\ 解析成 Markdown 语法
  const formulas = [];
  function stash(formula) {
    formulas.push(formula);
    return `\uE000${formulas.length - 1}\uE001`; // HTML 解析会移除 NUL，改用私用区字符
  }
  // 依次处理：块级 $$...$$（贪婪按行）、行内 $...$
  md = md.replace(/\$\$[\s\S]+?\$\$/g, stash);
  md = md.replace(/\$[^\n$]+?\$/g, stash);

  let html = marked.parse(md);
  html = DOMPurify.sanitize(html, { ADD_ATTR: ["target", "rel", "id", "name"] });
  // 外链新窗口打开
  html = html.replace(/<a\s+href="(https?:[^"]+)"/g, '<a href="$1" target="_blank" rel="noopener"');

  el.body.innerHTML = html;

  // 只还原文本节点，避免公式中的 <、> 和 & 被当作 HTML 解析。
  const walker = document.createTreeWalker(el.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.data.includes("\uE000")) {
      node.data = node.data.replace(/\uE000(\d+)\uE001/g, (token, i) => formulas[i] ?? token);
    }
  }

  // KaTeX 自动渲染（$...$ 与 $$...$$）
  if (window.renderMathInElement) {
    renderMathInElement(el.body, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false },
      ],
      throwOnError: false,
      ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"],
    });
  }

  // 拦截正文里的锚点链接（如文档开头的“目录”），用与左侧目录相同的跳转逻辑，
  // 避免触发 hashchange → loadFromHash → 误判为文档路径 → 弹回顶部。
  el.body.querySelectorAll('a[href^="#"]').forEach(a => {
    a.addEventListener("click", (e) => {
      const id = decodeURIComponent(a.getAttribute("href").slice(1));
      if (!id || !document.getElementById(id)) return;
      e.preventDefault();
      goToAnchorWhenReady(id);
    });
  });
}

function goToAnchorWhenReady(id) {
  if (isRendering) {
    pendingAnchor = id;
    return;
  }
  goToAnchor(id);
}

// ---------- 目录树状态 ----------
let tocRows = [];        // [{id, level, text, parent, el}]
let rowById = {};
let expanded = new Set(); // 已展开的节点 id

// 根据标题编号推断层级："1."→1, "1.1"→2, "1.1.1"→3；无编号按标签兜底
function inferLevel(text, tagLevel) {
  // 只把 "1. 标题" / "1.1 标题" / "1.1.1 标题" 当作章节编号；
  // 避免把 "60 维 actor 观测" 这类以数字开头的标题误判成一级章节。
  const m = text.match(/^(\d+(?:\.\d+)+)\.?\s/) || text.match(/^(\d+)\.\s/);
  if (m) return Math.min(m[1].split(".").length, 4);
  return tagLevel; // 🧮 小例子、目录 等无编号标题
}

function ancestorsOf(id) {
  const chain = [];
  let p = rowById[id]?.parent;
  while (p) { chain.push(p); p = rowById[p]?.parent; }
  return chain;
}

function refreshToc() {
  tocRows.forEach((r) => {
    if (!r.el) return;
    // 可见 = 所有祖先都已展开（顶层默认可见）
    let visible = !r.parent || ancestorsOf(r.id).every((a) => expanded.has(a));
    r.el.classList.toggle("hidden", !visible);
    const arrow = r.el.querySelector(".toc-arrow");
    if (arrow && !arrow.classList.contains("placeholder")) {
      arrow.classList.toggle("open", expanded.has(r.id));
    }
  });
}

function toggleNode(id) {
  expanded.has(id) ? expanded.delete(id) : expanded.add(id);
  refreshToc();
}
function expandNode(id) {
  ancestorsOf(id).forEach((a) => expanded.add(a));
  refreshToc();
}

// ---------- 构建目录（三级可折叠树） ----------
function buildToc() {
  const headings = [...el.body.querySelectorAll("h2, h3, h4")];
  tocItems = headings;
  expanded = new Set();

  // 1) 推断层级（并对重复标题 id 去重，避免 rowById 覆盖后 refreshToc 拿到空 el）
  const seenIds = new Map();
  tocRows = headings.map((h) => {
    const tagLevel = Number(h.tagName[1]);
    // KaTeX 同时生成 MathML 和可见公式，目录只取一份文字。
    const label = h.cloneNode(true);
    label.querySelectorAll(".katex-mathml").forEach(node => node.remove());
    const text = label.textContent;
    const level = inferLevel(text, tagLevel);
    let id = h.id || headingId(h.textContent, level);
    if (seenIds.has(id)) {
      const n = seenIds.get(id) + 1;
      seenIds.set(id, n);
      id = `${id}-${n}`;
    } else {
      seenIds.set(id, 1);
    }
    h.id = id;
    return { id, level, text, parent: null, el: null };
  });

  // 2) 用栈建立父子链：parent = 最近的更浅层级
  const stack = {};
  tocRows.forEach((r) => {
    for (let l = r.level - 1; l >= 1; l--) {
      if (stack[l]) { r.parent = stack[l]; break; }
    }
    stack[r.level] = r.id;
    for (let l = r.level + 1; l <= 4; l++) delete stack[l];
  });
  rowById = Object.fromEntries(tocRows.map((r) => [r.id, r]));

  // 3) 有子节点的集合
  const hasChildren = new Set(tocRows.filter((r) => r.parent).map((r) => r.parent));

  // 4) 渲染
  el.toc.innerHTML = tocRows.map((r) => {
    const arrow = hasChildren.has(r.id)
      ? `<span class="toc-arrow" title="展开/折叠">▸</span>`
      : `<span class="toc-arrow placeholder"></span>`;
    return `<div class="toc-row lvl-${r.level}" data-anchor="${r.id}" data-parent="${r.parent || ""}">
      <a href="${makeHash(currentDoc, r.id)}" class="toc-link" data-anchor="${r.id}">${r.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</a>
      ${arrow}
    </div>`;
  }).join("");

  // 5) 绑定 el 与事件
  el.toc.querySelectorAll(".toc-row").forEach((row) => {
    const r = rowById[row.dataset.anchor];
    if (r) r.el = row;
    const arrow = row.querySelector(".toc-arrow:not(.placeholder)");
    arrow?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleNode(row.dataset.anchor);
    });
    row.querySelector("a").addEventListener("click", (e) => {
      e.preventDefault();
      expandNode(row.dataset.anchor); // 只展开祖先链，不折叠自身
      goToAnchorWhenReady(row.dataset.anchor);
    });
  });

  tocLinks = [...el.toc.querySelectorAll("a")].map(a => ({ el: a, id: a.dataset.anchor }));
  lastActiveId = "";
  refreshToc();
}

function scrollToHeading(id) {
  measureHeadings();
  const idx = tocItems.findIndex(h => h.id === id);
  if (idx >= 0) {
    window.scrollTo({ top: Math.max(0, headingTops[idx] - 24), behavior: "auto" });
    return true;
  }
  const target = document.getElementById(id);
  if (target) {
    target.scrollIntoView({ behavior: "auto", block: "start" });
    return true;
  }
  return false;
}

function goToAnchor(id) {
  history.replaceState(null, "", makeHash(currentDoc, id));
  const myGen = ++scrollGeneration;
  // 立即跳转，绝不等待字体/CDN
  scrollToHeading(id);
  // 字体加载完可能改变页面高度，届时无感校正一次；仅当用户没再点击时生效
  fontsReady().then(() => {
    if (myGen === scrollGeneration) scrollToHeading(id);
  });
  closeSidebar();
}

// ---------- 目录滚动高亮（基于缓存，避免滚动中强制重排） ----------
function highlightToc() {
  if (!headingTops.length) return;
  const y = window.scrollY + 120;
  let idx = -1;
  for (let i = 0; i < headingTops.length; i++) {
    if (headingTops[i] <= y) idx = i;
    else break;
  }
  const activeId = idx >= 0 ? tocItems[idx].id : "";
  for (const link of tocLinks) {
    link.el.classList.toggle("active", link.id === activeId);
  }
  // 仅在高亮标题真正变化时才展开，避免每次滚动都重排目录 DOM
  if (activeId && activeId !== lastActiveId) {
    lastActiveId = activeId;
    expandNode(activeId);
  }
}

// ---------- 搜索 ----------
el.search?.addEventListener("input", () => {
  const q = el.search.value.trim().toLowerCase();
  expanded.clear();
  if (q) {
    // 命中节点：展开其整条祖先链，使匹配项可见
    tocRows.forEach((r) => {
      if (r.text.toLowerCase().includes(q)) ancestorsOf(r.id).forEach((a) => expanded.add(a));
    });
  }
  refreshToc();
});
window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    el.search?.focus();
  }
});

// ---------- 进度条 / 返回顶部 ----------
function updateProgress() {
  const h = document.documentElement;
  const max = h.scrollHeight - h.clientHeight;
  const pct = max > 0 ? (h.scrollTop / max) * 100 : 0;
  el.progress.style.width = pct + "%";
  el.backToTop.classList.toggle("show", h.scrollTop > 300);
  highlightToc();
}
// 用 rAF 节流，平滑滚动时每个动画帧最多跑一次，避免掉帧
window.addEventListener("scroll", () => {
  if (scrollTicking) return;
  scrollTicking = true;
  requestAnimationFrame(() => {
    updateProgress();
    scrollTicking = false;
  });
}, { passive: true });
el.backToTop?.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));

// ---------- 移动端侧栏 ----------
function closeSidebar() {
  el.sidebar.classList.remove("open");
  el.overlay.classList.remove("show");
}
el.menuToggle?.addEventListener("click", () => {
  el.sidebar.classList.toggle("open");
  el.overlay.classList.toggle("show", el.sidebar.classList.contains("open"));
});
el.overlay?.addEventListener("click", closeSidebar);

// ---------- 启动 ----------
if (!location.hash) history.replaceState(null, "", makeHash(DEFAULT_DOC, ""));
loadFromHash();
