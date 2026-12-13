/* ============================================================
 * 学习笔记站点逻辑
 * - 纯前端，无构建步骤：直接读取仓库里的 .md 并在浏览器渲染
 * - 文档列表从 DOCS 清单读取（见下方），也可自动探测
 * ============================================================ */

// ---------- 文档清单 ----------
// 想新增笔记：在这里加一行，或者把 AUTO_DISCOVER 打开并维护 docs-index.json。
const DOCS = [
  { path: "仿真基础入门/仿真基础入门_重构版.md", title: "仿真基础入门", icon: "📘" },
];

const DEFAULT_DOC = DOCS[0].path;

// ---------- DOM ----------
const el = {
  docList: document.getElementById("doc-list"),
  toc: document.getElementById("toc"),
  body: document.getElementById("markdown-body"),
  loading: document.getElementById("loading"),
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
  if (i === -1) return { path: raw, anchor: "" };
  return { path: raw.slice(0, i), anchor: raw.slice(i + 1) };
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
async function loadFromHash() {
  const { path, anchor } = parseHash();
  let docPath = path;
  if (!DOCS.some((d) => d.path === docPath)) docPath = DEFAULT_DOC;
  currentDoc = docPath;

  el.loading.style.display = "block";
  el.body.innerHTML = "";
  renderDocList();

  try {
    const res = await fetch(docPath + "?t=" + Date.now());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const md = await res.text();
    renderMarkdown(md);
    el.loading.style.display = "none";
    buildToc();

    if (anchor) {
      setTimeout(() => {
        const target = document.getElementById(anchor) || document.querySelector(`[name="${CSS.escape(anchor)}"]`);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    } else {
      window.scrollTo({ top: 0 });
    }
    updateProgress();
  } catch (err) {
    el.loading.textContent = `加载失败：${err.message}。请确认通过本地服务器或 GitHub Pages 打开（不要用 file:// 直接打开）。`;
    el.loading.style.display = "block";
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
}

// ---------- 目录树状态 ----------
let tocRows = [];        // [{id, level, text, parent, el}]
let rowById = {};
let expanded = new Set(); // 已展开的节点 id

// 根据标题编号推断层级："1."→1, "1.1"→2, "1.1.1"→3；无编号按标签兜底
function inferLevel(text, tagLevel) {
  // 匹配行首 "1. " / "1.1 " / "1.1.1 " 形式（编号后可带一个点，再跟空格）
  const m = text.match(/^(\d+(?:\.\d+)*)\.?\s/);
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

  // 1) 推断层级
  tocRows = headings.map((h) => {
    const tagLevel = Number(h.tagName[1]);
    // KaTeX 同时生成 MathML 和可见公式，目录只取一份文字。
    const label = h.cloneNode(true);
    label.querySelectorAll(".katex-mathml").forEach(node => node.remove());
    const text = label.textContent;
    const level = inferLevel(text, tagLevel);
    const id = h.id || headingId(h.textContent, level);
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
      expandNode(row.dataset.anchor); // 展开自身祖先链
      toggleNode(row.dataset.anchor);  // 若自身有子，也展开
      goToAnchor(row.dataset.anchor);
    });
  });

  refreshToc();
}

function goToAnchor(id) {
  history.replaceState(null, "", makeHash(currentDoc, id));
  const target = document.getElementById(id);
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  closeSidebar();
}

// ---------- 目录滚动高亮 ----------
function highlightToc() {
  let activeId = "";
  for (const h of tocItems) {
    if (h.getBoundingClientRect().top <= 120) activeId = h.id;
    else break;
  }
  el.toc.querySelectorAll("a").forEach((a) => {
    a.classList.toggle("active", a.dataset.anchor === activeId);
  });
  if (activeId) expandNode(activeId); // 跟随当前位置自动展开祖先链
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
window.addEventListener("scroll", updateProgress, { passive: true });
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
if (!location.hash) location.hash = makeHash(DEFAULT_DOC, "");
loadFromHash();
