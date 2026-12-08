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
    return `\u0000FORMULA${formulas.length - 1}\u0000`; // 用不可见字符做占位
  }
  // 依次处理：块级 $$...$$（贪婪按行）、行内 $...$
  md = md.replace(/\$\$[\s\S]+?\$\$/g, stash);
  md = md.replace(/\$[^\n$]+?\$/g, stash);

  let html = marked.parse(md);
  html = DOMPurify.sanitize(html, { ADD_ATTR: ["target", "rel", "id", "name"] });
  // 外链新窗口打开
  html = html.replace(/<a\s+href="(https?:[^"]+)"/g, '<a href="$1" target="_blank" rel="noopener"');

  // 还原公式
  html = html.replace(/\u0000FORMULA(\d+)\u0000/g, (_, i) => formulas[Number(i)]);
  el.body.innerHTML = html;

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

// ---------- 目录展开 / 折叠 ----------
function expandParent(parentRow) {
  if (!parentRow) return;
  parentRow.classList.add("expanded");
  parentRow.querySelector(".toc-arrow")?.classList.add("open");
  el.toc.querySelectorAll(`.toc-child[data-parent="${parentRow.dataset.anchor}"]`)
    .forEach((c) => c.classList.remove("collapsed"));
}
function toggleParent(parentRow) {
  const expanded = parentRow.classList.toggle("expanded");
  parentRow.querySelector(".toc-arrow")?.classList.toggle("open", expanded);
  el.toc.querySelectorAll(`.toc-child[data-parent="${parentRow.dataset.anchor}"]`)
    .forEach((c) => c.classList.toggle("collapsed", !expanded));
}

// ---------- 构建目录（可折叠） ----------
function buildToc() {
  const headings = [...el.body.querySelectorAll("h2, h3, h4")];
  tocItems = headings;

  let currentParent = null;
  const rows = headings.map((h) => {
    const level = h.tagName.toLowerCase();
    const id = h.id || headingId(h.textContent, level[1]);
    h.id = id;
    if (level === "h2") {
      currentParent = id;
      return { id, level: 2, text: h.textContent, parent: null };
    }
    return { id, level: Number(level[1]), text: h.textContent, parent: currentParent };
  });

  const hasChildren = new Set(rows.filter((r) => r.parent).map((r) => r.parent));

  el.toc.innerHTML = rows.map((r) => {
    if (r.level === 2) {
      const arrow = hasChildren.has(r.id)
        ? `<span class="toc-arrow" title="展开/折叠子标题">▸</span>`
        : `<span class="toc-arrow placeholder"></span>`;
      return `<div class="toc-row toc-parent" data-anchor="${r.id}">
        <a href="${makeHash(currentDoc, r.id)}" class="lvl-2" data-anchor="${r.id}">${r.text}</a>
        ${arrow}
      </div>`;
    }
    return `<div class="toc-row toc-child collapsed" data-parent="${r.parent}">
      <a href="${makeHash(currentDoc, r.id)}" class="lvl-${r.level}" data-anchor="${r.id}">${r.text}</a>
    </div>`;
  }).join("");

  // 箭头：展开/折叠
  el.toc.querySelectorAll(".toc-parent .toc-arrow:not(.placeholder)").forEach((arrow) => {
    arrow.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleParent(arrow.closest(".toc-parent"));
    });
  });
  // 父标题文字：跳转 + 顺带展开
  el.toc.querySelectorAll(".toc-parent a").forEach((a) => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      expandParent(a.closest(".toc-parent"));
      goToAnchor(a.dataset.anchor);
    });
  });
  // 子标题：跳转
  el.toc.querySelectorAll(".toc-child a").forEach((a) => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      goToAnchor(a.dataset.anchor);
    });
  });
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
  // 激活子标题时，自动展开其父节点
  if (activeId) {
    const activeLink = el.toc.querySelector(`a[data-anchor="${activeId}"]`);
    const row = activeLink?.closest(".toc-row");
    if (row?.classList.contains("toc-child")) {
      expandParent(el.toc.querySelector(`.toc-parent[data-anchor="${row.dataset.parent}"]`));
    }
  }
}

// ---------- 搜索 ----------
el.search?.addEventListener("input", () => {
  const q = el.search.value.trim().toLowerCase();
  el.toc.querySelectorAll(".toc-row").forEach((row) => {
    const link = row.querySelector("a");
    row.classList.toggle("hidden", q !== "" && !link.textContent.toLowerCase().includes(q));
  });
  // 搜索命中子项时自动展开其父节点
  if (q) {
    el.toc.querySelectorAll(".toc-child:not(.hidden)").forEach((row) => {
      expandParent(el.toc.querySelector(`.toc-parent[data-anchor="${row.dataset.parent}"]`));
    });
  }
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
