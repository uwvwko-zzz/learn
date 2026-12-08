// ============ 主题切换（记忆到 localStorage） ============
(function () {
  const root = document.documentElement;
  const saved = localStorage.getItem("site-theme");
  if (saved === "dark" || saved === "light") {
    root.setAttribute("data-theme", saved);
  } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
    root.setAttribute("data-theme", "dark");
  }
  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    localStorage.setItem("site-theme", next);
  });
})();

// ============ 阅读进度条 ============
(function () {
  const bar = document.getElementById("progress");
  function update() {
    const h = document.documentElement;
    const p = h.scrollHeight - h.clientHeight;
    bar.style.width = (p > 0 ? (h.scrollTop / p) * 100 : 0) + "%";
  }
  window.addEventListener("scroll", update, { passive: true });
  update();
})();

// ============ 滚动淡入 ============
(function () {
  const els = document.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window)) {
    els.forEach((e) => e.classList.add("visible"));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("visible");
          io.unobserve(e.target);
        }
      });
    },
    { threshold: 0.08 }
  );
  els.forEach((e) => io.observe(e));
})();

// ============ 导航高亮当前区块 ============
(function () {
  const items = document.querySelectorAll('.dock-item[href^="#"]');
  const sections = [...items].map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);
  if (!("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        items.forEach((a) => a.classList.remove("active"));
        const active = [...items].find((a) => a.getAttribute("href") === "#" + e.target.id);
        active?.classList.add("active");
      });
    },
    { rootMargin: "-40% 0px -55% 0px" }
  );
  sections.forEach((s) => io.observe(s));
})();
